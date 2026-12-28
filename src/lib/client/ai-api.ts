import { z } from "zod";
import {
  AI_CLIENT_TIMEOUT_MS,
  AnalyzeCratePhotoResponseSchema,
  MAX_DRAFT_CANDIDATES,
  ParseInvoicesResponseSchema,
  UPLOAD_LIMITS,
  type AnalyzeCratePhotoResponse,
  type ParseInvoicesResponse,
} from "@/lib/contracts";
import { isSessionError, requestJson, type ApiResult, type FetchLike } from "./request";

/**
 * Browser client for the AI route handlers. Every call goes through requestJson
 * (deadline, Zod-parsed success body, the server's Spanish error envelope): nothing
 * here throws.
 */

export interface AiRequestOptions {
  /** Injected in tests. */
  fetchImpl?: FetchLike;
  /** Defaults to AI_CLIENT_TIMEOUT_MS (the routes' maxDuration plus a margin). */
  timeoutMs?: number;
}

type InvoiceFileError = ParseInvoicesResponse["errors"][number];
type ApiFailure<T> = Extract<ApiResult<T>, { ok: false }>;

const AI_TIMEOUT_MESSAGE = "La lectura está tardando demasiado. Revisa la cobertura e inténtalo de nuevo.";

const InvoiceFileErrorsSchema = z.object({ errors: ParseInvoicesResponseSchema.shape.errors });

/**
 * Per-file reasons carried in error.details by the parse-invoices failures where no
 * factura could be read (422 NO_READABLE_INVOICES, 500 INGEST_FAILED, 429, 503).
 * Anything else yields [].
 */
export function invoiceFileErrors(details: unknown): InvoiceFileError[] {
  const parsed = InvoiceFileErrorsSchema.safeParse(details);
  return parsed.success ? parsed.data.errors : [];
}

/**
 * Groups prepared files, in order, into requests of at most UPLOAD_LIMITS.bytesPerRequest
 * and UPLOAD_LIMITS.filesPerRequest: the platform rejects bigger request bodies before
 * the route runs. Each file already fits on its own (prepareUploads checks it).
 */
export function uploadBatches(files: readonly File[]): File[][] {
  const batches: File[][] = [];
  let batch: File[] = [];
  let bytes = 0;
  for (const file of files) {
    const full = batch.length === UPLOAD_LIMITS.filesPerRequest || bytes + file.size > UPLOAD_LIMITS.bytesPerRequest;
    if (batch.length > 0 && full) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(file);
    bytes += file.size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

function postInvoiceBatch(files: readonly File[], options: AiRequestOptions): Promise<ApiResult<ParseInvoicesResponse>> {
  const form = new FormData();
  for (const f of files) form.append("files", f, f.name);
  return requestJson("/api/ai/parse-invoices", {
    method: "POST",
    form,
    schema: ParseInvoicesResponseSchema,
    timeoutMs: options.timeoutMs ?? AI_CLIENT_TIMEOUT_MS,
    messages: { TIMEOUT: AI_TIMEOUT_MESSAGE },
    fetchImpl: options.fetchImpl,
  });
}

/** Why each file of a failed request was not read: the server's per-file reasons, else the request's own error. */
function failedBatchErrors(files: readonly File[], failure: ApiFailure<ParseInvoicesResponse>): InvoiceFileError[] {
  const perFile = invoiceFileErrors(failure.details);
  return perFile.length > 0 ? perFile : files.map((f) => ({ file: f.name, code: failure.code, message: failure.message }));
}

/**
 * POST /api/ai/parse-invoices, one request per batch (see uploadBatches), one after
 * another. One batch answers exactly what the server said. Several batches are merged:
 * a failed batch becomes per-file errors so the facturas already read are kept, and the
 * call fails only when nothing was read (details.errors then lists every file). An
 * expired session stops at once: the next batches would fail the same way.
 */
export async function parseInvoices(batches: readonly (readonly File[])[], options: AiRequestOptions = {}): Promise<ApiResult<ParseInvoicesResponse>> {
  if (batches.length === 1) return postInvoiceBatch(batches[0], options);

  const merged: ParseInvoicesResponse = { invoices: [], errors: [] };
  let firstFailure: ApiFailure<ParseInvoicesResponse> | null = null;
  for (const files of batches) {
    const res = await postInvoiceBatch(files, options);
    if (res.ok) {
      merged.invoices.push(...res.data.invoices);
      merged.errors.push(...res.data.errors);
      continue;
    }
    if (isSessionError(res)) return res;
    firstFailure ??= res;
    merged.errors.push(...failedBatchErrors(files, res));
  }
  if (firstFailure !== null && merged.invoices.length === 0) return { ...firstFailure, details: { errors: merged.errors } };
  return { ok: true, data: merged };
}

/**
 * POST /api/ai/analyze-crate-photo: "photo" plus "invoice_line_ids" (the lines the owner
 * sees). Without ids, or with more than MAX_DRAFT_CANDIDATES, the server picks every draft
 * and the recently published lines with crates left.
 */
export function analyzeCratePhoto(photo: File, invoiceLineIds: readonly string[], options: AiRequestOptions = {}): Promise<ApiResult<AnalyzeCratePhotoResponse>> {
  const form = new FormData();
  form.append("photo", photo, photo.name);
  if (invoiceLineIds.length > 0 && invoiceLineIds.length <= MAX_DRAFT_CANDIDATES) form.append("invoice_line_ids", JSON.stringify(invoiceLineIds));
  return requestJson("/api/ai/analyze-crate-photo", {
    method: "POST",
    form,
    schema: AnalyzeCratePhotoResponseSchema,
    timeoutMs: options.timeoutMs ?? AI_CLIENT_TIMEOUT_MS,
    messages: { TIMEOUT: AI_TIMEOUT_MESSAGE },
    fetchImpl: options.fetchImpl,
  });
}
