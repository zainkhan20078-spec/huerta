import "server-only";
import { ParseInvoicesResponseSchema, UPLOAD_LIMITS, type ParseInvoicesResponse } from "../contracts";
import { AppError, describeError } from "../errors";
import { log, zodSummary } from "../log";
import { gramsToKg } from "../money";
import { isPublicDemo } from "../public-demo/config";
import { readIncomingFile, type IncomingFile } from "../storage/incoming";
import { INVOICE_MIMES } from "../storage/sniff";
import { datedObjectPath, storageRef, uploadObject } from "../storage/upload";
import { getServiceClient, STORAGE_BUCKETS, type ServiceClient } from "../supabase/server";
import { madridToday } from "../time";
import { mapWithConcurrency } from "./concurrency";
import { AI_ERROR_MESSAGES_ES, aiAppError, isAiError, type AiErrorCode } from "./errors";
import { assertAiConfigured, generateStructured } from "./gemini";
import { buildIngestPayload, scannedLinesNotStored, type IngestResult } from "./invoice-ingest";
import {
  buildInvoiceUserPrompt,
  INVOICE_EXTRACTION_JSON_SCHEMA,
  INVOICE_SYSTEM_INSTRUCTION,
  INVOICE_UNREADABLE_MESSAGES_ES,
  INVOICE_UNIT_INSTRUCTION,
  INVOICE_UNIT_JSON_SCHEMA,
  InvoiceExtractionSchema,
  InvoiceUnitExtractionSchema,
  type InvoiceExtraction,
} from "./invoice-extraction";
import { buildExistingNameIndex, isPackagedLine, mergeInvoicePages, processExtractedLine, processUnitLine, type FileExtraction, type MergedInvoice, type ProcessedLine, type ProcessedUnitLine } from "./invoice-postprocess";
import { formatCount, formatEur, formatInt } from "../money";
import { ingestParsedInvoice, loadExistingProducts } from "./repository";

/**
 * POST /api/ai/parse-invoices orchestration (spec §S2.1):
 * validate files -> upload originals (best effort) -> one Gemini call per file
 * (concurrency 3) -> merge pages -> post-process lines -> ingest_parsed_invoice per invoice.
 * Per-file problems become `errors[]` entries; the rest of the batch continues.
 * Returns the response body, or throws AppError when no invoice could be saved.
 */

export const MAX_INVOICE_FILES = UPLOAD_LIMITS.filesPerRequest;
export const GEMINI_CONCURRENCY = 3;
const INVOICE_TIMEOUT_MS = 40_000;
const INVOICE_THINKING_BUDGET = 1_024;
const INVOICE_MAX_OUTPUT_TOKENS = 16_384;
const MAX_NAME_IN_MESSAGE = 60;
const MAX_NAMES_IN_DUPLICATE_MESSAGE = 5;

const TRANSIENT_AI_CODES: readonly AiErrorCode[] = ["AI_TIMEOUT", "AI_RATE_LIMITED", "AI_UNAVAILABLE"];

function transientAiCode(code: string): AiErrorCode | null {
  return TRANSIENT_AI_CODES.find((c) => c === code) ?? null;
}

type FileError = ParseInvoicesResponse["errors"][number];
type ResponseInvoice = ParseInvoicesResponse["invoices"][number];
interface IndexedError extends FileError {
  order: number;
}

type AcceptedFile = IncomingFile & { index: number };
type Extraction = { ok: true; document: InvoiceExtraction } | { ok: false; code: string; message: string };

async function uploadOriginal(client: ServiceClient, file: AcceptedFile, now: Date): Promise<string | null> {
  // Public demo: nothing a visitor uploads is stored.
  if (isPublicDemo()) return null;
  try {
    const { path } = await uploadObject(STORAGE_BUCKETS.invoiceScans, datedObjectPath(file.ext, now), file.bytes, file.mime, { client });
    return storageRef(STORAGE_BUCKETS.invoiceScans, path);
  } catch (err) {
    // Losing the scan must never lose the extraction.
    log.warn("ai.parse_invoices.original_upload_failed", { file: file.index }, err);
    return null;
  }
}

/**
 * "Envasados por unidades": `on` reads and stores lines by the case, `off` reads them and says that they were not added,
 * `none` = the app does not have the feature yet, and the reader is asked what it always was.
 */
export type PackagedReading = "on" | "off" | "none";

async function extractDocument(file: AcceptedFile, existingNames: readonly string[], deadlineAt: number, packaged: PackagedReading): Promise<Extraction> {
  try {
    const document = await generateStructured({
      label: `invoice#${file.index + 1}`,
      parts: [{ inlineData: { mimeType: file.mime, data: file.bytes.toString("base64") } }, { text: buildInvoiceUserPrompt(existingNames) }],
      jsonSchema: packaged === "none" ? INVOICE_EXTRACTION_JSON_SCHEMA : INVOICE_UNIT_JSON_SCHEMA,
      zodSchema: packaged === "none" ? InvoiceExtractionSchema : InvoiceUnitExtractionSchema,
      systemInstruction: packaged === "none" ? INVOICE_SYSTEM_INSTRUCTION : INVOICE_UNIT_INSTRUCTION,
      timeoutMs: INVOICE_TIMEOUT_MS,
      deadlineAt,
      thinkingBudget: INVOICE_THINKING_BUDGET,
      maxOutputTokens: INVOICE_MAX_OUTPUT_TOKENS,
    });
    if (!document.readable) return { ok: false, code: "UNREADABLE_IMAGE", message: INVOICE_UNREADABLE_MESSAGES_ES[document.unreadable_reason] };
    if (!document.is_invoice_document) {
      return { ok: false, code: "NOT_AN_INVOICE", message: "Este archivo no parece una factura ni un albarán de proveedor." };
    }
    if (document.line_items.length === 0) {
      return { ok: false, code: "NO_LINE_ITEMS", message: "No se encontraron líneas de producto en este documento." };
    }
    return { ok: true, document };
  } catch (err) {
    if (isAiError(err)) return { ok: false, code: err.code, message: AI_ERROR_MESSAGES_ES[err.code] };
    log.error("ai.parse_invoices.extraction_failed", { file: file.index }, err);
    return { ok: false, code: "AI_UNAVAILABLE", message: AI_ERROR_MESSAGES_ES.AI_UNAVAILABLE };
  }
}

/**
 * Lines are listed only when THIS call stored them. A duplicate (re-scan) stores nothing:
 * its scanned values must never be paired with the ids of lines saved by an earlier scan.
 */
function toResponseInvoice(invoice: MergedInvoice, all: ReadonlyArray<ProcessedLine | ProcessedUnitLine>, result: IngestResult): ResponseInvoice {
  const lines = all.filter((l): l is ProcessedLine => !("line_amount" in l));
  // As stored, without those by the case.
  const storedLines = result.lines.filter((_, i) => !all[i] || !("line_amount" in all[i]));
  let responseLines: ResponseInvoice["lines"] = [];
  if (result.duplicate) {
    // Nothing stored here; scannedLinesNotStored() reports what this scan would have added.
  } else if (result.lines.length === all.length) {
    // Lines by the case are told apart (the response has no shape for them yet): only the weighed ones are listed.
    responseLines = lines.flatMap((line, i) => {
      const stored = storedLines[i];
      return [{
        supplier_name: invoice.supplier_name,
        raw_product_name: line.raw_product_name,
        normalized_product_name: stored.product_name || line.normalized_product_name,
        category_bracket: line.category_bracket,
        brand_on_invoice: line.brand_on_invoice,
        crates_bought: line.crates_bought,
        total_weight_kg: gramsToKg(line.total_weight_grams),
        cost_per_kg: line.cost_per_kg,
        suggested_retail_price: line.suggested_retail_price,
        invoice_line_id: stored.invoice_line_id,
        product_id: stored.product_id,
        needs_review: stored.needs_review || line.needs_review,
        review_reasons: line.review_reasons,
        iva_percent: line.iva_percent,
        iva_printed: line.iva_printed,
      }];
    });
  } else {
    // A fresh insert returns exactly the payload lines; anything else is a contract breach.
    log.error("ai.parse_invoices.line_count_mismatch", { sent: all.length, returned: result.lines.length });
  }
  return {
    invoice_id: result.invoice_id,
    supplier_name: invoice.supplier_name,
    invoice_number: invoice.invoice_number,
    duplicate: result.duplicate,
    source_files: invoice.source_files,
    lines: responseLines,
  };
}

/** Phones often upload every page as "image.jpg": make names distinguishable in errors[] / source_files. */
function uniqueNamer(): (name: string) => string {
  const seen = new Map<string, number>();
  return (name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  };
}

function shortName(name: string): string {
  return name.length > MAX_NAME_IN_MESSAGE ? `${name.slice(0, MAX_NAME_IN_MESSAGE - 1)}…` : name;
}

/** Re-scan of a registered factura whose scanned lines are not all stored (e.g. a retaken page 2). */
function duplicateLinesMessage(invoiceNumber: string | null, notSaved: ReadonlyArray<Pick<ProcessedLine, "normalized_product_name">>): string {
  const n = notSaved.length;
  let names = notSaved
    .slice(0, MAX_NAMES_IN_DUPLICATE_MESSAGE)
    .map((l) => `«${shortName(l.normalized_product_name)}»`)
    .join(", ");
  if (n > MAX_NAMES_IN_DUPLICATE_MESSAGE) names += ` y ${n - MAX_NAMES_IN_DUPLICATE_MESSAGE} más`;
  const invoiceLabel = invoiceNumber ? `La factura nº ${invoiceNumber}` : "Esta factura";
  const lost = n === 1 ? "1 línea leída no se ha guardado" : `${n} líneas leídas no se han guardado`;
  return `${invoiceLabel} ya estaba registrada y ${lost}: ${names}. ${n === 1 ? "Añádela" : "Añádelas"} con «Añadir a mano».`;
}

/**
 * Nothing was saved: 500 when saving failed, the AI failure when every file hit the same
 * transient one (503 when they differ), else 422 NO_READABLE_INVOICES. details.errors lists every file.
 */
function noInvoicesError(errors: readonly FileError[], ingestFailures: number): AppError {
  const details = { errors };
  if (ingestFailures > 0) return new AppError(500, "INGEST_FAILED", "No se pudieron guardar las facturas leídas. Inténtalo de nuevo.", details);
  // Read, but every line was refused: not a reading failure, and each line says why.
  if (errors.length > 0 && errors.every((e) => e.code === "INVALID_LINE")) {
    return new AppError(422, "NO_SAVED_LINES", "No se ha guardado ninguna línea de las facturas. Añádelas con «Añadir a mano».", details);
  }
  const transient = errors.map((e) => transientAiCode(e.code));
  if (transient.length > 0 && transient.every((code) => code !== null)) {
    const [first] = transient;
    const same = transient.every((code) => code === first);
    return aiAppError(same && first ? first : "AI_UNAVAILABLE", details);
  }
  return new AppError(422, "NO_READABLE_INVOICES", "No se ha podido leer ninguna factura. Revisa los avisos de cada archivo.", details);
}

/** What a line by the case says of itself in the summary. */
function packagedWords(line: ProcessedUnitLine): string {
  const size = line.units_per_case === null ? "falta cuántas unidades trae la caja" : `cajas de ${formatInt(line.units_per_case)}`;
  return `«${shortName(line.normalized_product_name)}»: ${formatCount(line.crates_bought, { one: "caja", other: "cajas" })}, ${size}, ${formatEur(line.line_amount)}.`;
}

export async function parseInvoiceFiles(files: readonly File[], options: { deadlineAt: number; now?: Date; packaged?: PackagedReading }): Promise<ParseInvoicesResponse> {
  const packaged = options.packaged ?? "none";
  const now = options.now ?? new Date();
  try {
    assertAiConfigured();
  } catch (err) {
    throw isAiError(err) ? aiAppError(err.code) : err;
  }

  const errors: IndexedError[] = [];
  const accepted: AcceptedFile[] = [];
  const uniqueName = uniqueNamer();
  for (const [index, file] of files.entries()) {
    const read = await readIncomingFile(file, INVOICE_MIMES, `archivo-${index + 1}`);
    if (read.ok) accepted.push({ ...read.file, name: uniqueName(read.file.name), index });
    else errors.push({ file: uniqueName(read.name), code: read.code, message: read.message, order: index });
  }
  const publicErrors = (): FileError[] => [...errors].sort((a, b) => a.order - b.order).map(({ file, code, message }) => ({ file, code, message }));
  if (accepted.length === 0) throw noInvoicesError(publicErrors(), 0);

  const client = getServiceClient();
  const uploads = Promise.all(accepted.map((f) => uploadOriginal(client, f, now)));
  const products = await loadExistingProducts(client);
  const existingNames = products.map((p) => p.name);
  const rates = new Map(products.flatMap((p) => (p.iva === null ? [] : [[p.name, p.iva] as const])));
  const extractions = await mapWithConcurrency(accepted, GEMINI_CONCURRENCY, (f) => extractDocument(f, existingNames, options.deadlineAt, packaged));
  const refs = await uploads;

  const readable: FileExtraction[] = [];
  extractions.forEach((result, i) => {
    const file = accepted[i];
    if (result.ok) readable.push({ fileIndex: file.index, fileName: file.name, storageRef: refs[i], document: result.document });
    else errors.push({ file: file.name, code: result.code, message: result.message, order: file.index });
  });

  const nameIndex = buildExistingNameIndex(existingNames);
  const invoices: ResponseInvoice[] = [];
  let ingestFailures = 0;
  // Sequential on purpose: invoices of the same new supplier would race on its unique index.
  for (const invoice of mergeInvoicePages(readable, madridToday(now))) {
    const label = invoice.source_files.join(", ");
    const order = Math.min(...invoice.file_indexes);
    const invoiceReasons = invoice.supplier_identified ? [] : ["Proveedor no identificado en el documento."];
    const lines: Array<ProcessedLine | ProcessedUnitLine> = [];
    let left = 0;
    for (const item of invoice.items) {
      const byCase = packaged !== "none" && isPackagedLine(item);
      if (byCase && packaged === "off") {
        left++;
        continue;
      }
      const outcome = byCase ? processUnitLine(item, nameIndex, invoiceReasons, rates) : processExtractedLine(item, nameIndex, invoiceReasons, rates);
      if (outcome.ok) lines.push(outcome.line);
      else {
        errors.push({
          file: label,
          code: "INVALID_LINE",
          message: `Línea «${shortName(outcome.productName)}» descartada: ${outcome.reason}. Añádela con «Añadir a mano».`,
          order,
        });
      }
    }
    if (left > 0) {
      const said = `${formatCount(left, { one: "línea de envasados no se ha añadido", other: "líneas de envasados no se han añadido" })}: «Envasados por unidades» está apagado.`;
      errors.push({ file: label, code: "INVALID_LINE", message: said, order });
    }
    if (lines.length === 0) continue;

    let ingested: IngestResult;
    try {
      ingested = await ingestParsedInvoice(client, buildIngestPayload(invoice, lines));
    } catch (err) {
      // One invoice that cannot be saved must not lose the others: report it in errors[].
      const failure = describeError(err);
      if (failure.unexpected) log.error("ai.parse_invoices.ingest_failed", { code: failure.code }, err);
      else log.warn("ai.parse_invoices.ingest_rejected", { code: failure.code }, err);
      ingestFailures++;
      errors.push({ file: label, code: failure.code, message: failure.message, order });
      continue;
    }
    invoices.push(toResponseInvoice(invoice, lines, ingested));
    if (!ingested.duplicate) {
      for (const line of lines) if ("line_amount" in line) errors.push({ file: label, code: "PACKAGED_LINE", message: packagedWords(line), order });
    }
    if (ingested.duplicate) {
      const notSaved = scannedLinesNotStored(lines, ingested.lines);
      if (notSaved.length > 0) {
        errors.push({ file: label, code: "DUPLICATE_LINES_NOT_SAVED", message: duplicateLinesMessage(invoice.invoice_number, notSaved), order });
      }
    }
  }

  if (invoices.length === 0) throw noInvoicesError(publicErrors(), ingestFailures);

  const checked = ParseInvoicesResponseSchema.safeParse({ invoices, errors: publicErrors() });
  if (!checked.success) throw new Error(`parse-invoices response failed contract validation (${zodSummary(checked.error)})`);
  return checked.data;
}
