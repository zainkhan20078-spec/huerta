import { categoryRate, isIvaRate } from "../admin/rates";
import type { IvaRate } from "../contracts";
import { applyMarkup, DEFAULT_MARKUP_PERCENT, formatCostPerKg, formatCrates, formatEur, formatInt, formatKg, kgToGrams, lineTotal, MAX_COST_PER_KG, MAX_PRICE_PER_KG, roundHalfUp, toCents } from "../money";
import { CRATE_WEIGHT_RANGE, isCrateWeight } from "../crates";
import { daysBetween } from "../time";
import { INGEST_MAX_CRATES_PER_LINE, INGEST_MAX_LINE_WEIGHT_GRAMS, INGEST_TEXT_LIMITS } from "./ingest-limits";
import type { ExtractedLineItem, InvoiceExtraction } from "./invoice-extraction";
import { cleanOptional, collapseSpaces, foldText, sentenceCase, sliceUnits, truncateWords } from "./text";

/**
 * Pure post-processing of Gemini invoice output (ARCHITECTURE.md §7):
 * normalise names, compute the suggested retail price, run sanity checks that set
 * `needs_review` + `review_reasons` (never silently "fix" values), and merge the
 * pages of multi-page invoices uploaded as separate files. Every text value is
 * clamped to the limits of ingest_parsed_invoice (./ingest-limits.ts).
 */

export const SUGGESTED_MARKUP_PERCENT = DEFAULT_MARKUP_PERCENT;
export const MAX_PLAUSIBLE_COST_PER_KG = 60;
export const MIN_KG_PER_CRATE = 0.25;
export const MAX_KG_PER_CRATE = 40;
export const LINE_TOTAL_TOLERANCE_RATIO = 0.02;
export const LINE_TOTAL_TOLERANCE_CENTS = 5;
/** Names the AI creates stay short enough for a POS button (the SQL limit is higher). */
export const MAX_PRODUCT_NAME_LENGTH = 80;
/** 100 t: far above any real wholesale line; protects the bigint/grams math from garbage. */
export const MAX_LINE_WEIGHT_KG = INGEST_MAX_LINE_WEIGHT_GRAMS / 1000;
export const MAX_CRATES_PER_LINE = INGEST_MAX_CRATES_PER_LINE;
export const UNKNOWN_SUPPLIER_NAME = "Proveedor sin identificar";

// ---------------------------------------------------------------------------
// Product names
// ---------------------------------------------------------------------------

/** Size, grade and packaging words that never belong in a retail product name (folded form). */
const NOISE_WORDS: ReadonlySet<string> = new Set([
  "cat", "categ", "categoria", "cal", "calibre", "kg", "kgs", "kilo", "kilos", "gr", "grs", "g", "uds", "ud", "unid",
  "caja", "cajas", "cj", "cjs", "bulto", "bultos", "malla", "mallas", "saco", "sacos", "granel", "bandeja", "bandejas",
  "i", "ii", "iii", "aa", "aaa", "xl", "xxl", "extra", "primera", "segunda", "lote", "origen",
]);
/** Connectors that must not dangle at the start/end after noise removal. */
const EDGE_STOPWORDS: ReadonlySet<string> = new Set(["de", "del", "la", "el", "los", "las", "en", "con", "y", "a", "por"]);

function isNoiseWord(word: string, brandWords: ReadonlySet<string>): boolean {
  const f = foldText(word);
  if (f === "") return true; // pure punctuation
  if (/\d/.test(f)) return true; // "10kg", "3", "80/90", "c3", "1ª"
  if (NOISE_WORDS.has(f)) return true;
  return f.split(" ").every((part) => brandWords.has(part));
}

/**
 * "TOM. DANIELA ZESPRI CAL.3 (16 KG)" + brand "Zespri" -> "Tom. daniela".
 * Trims, collapses spaces, removes parentheses, brand words and size/grade/packaging
 * codes, then applies sentence case. Returns "" when nothing meaningful remains.
 */
export function normalizeProductName(name: string, brand: string | null): string {
  const brandWords = new Set(
    foldText(brand ?? "")
      .split(" ")
      .filter((w) => w.length >= 3),
  );
  const withoutGroups = name.normalize("NFC").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/[*"“”«»_|]/g, " ");
  const words = collapseSpaces(withoutGroups)
    .split(" ")
    .map((w) => w.replace(/^[-.,;:/]+|[-,;:/]+$/g, ""))
    .filter((w) => w.length > 0 && !isNoiseWord(w, brandWords));
  while (words.length > 0 && EDGE_STOPWORDS.has(foldText(words[words.length - 1]))) words.pop();
  while (words.length > 0 && EDGE_STOPWORDS.has(foldText(words[0]))) words.shift();
  const cleaned = words.join(" ").replace(/[.,;:-]+$/, "");
  return cleaned ? truncateWords(sentenceCase(cleaned), MAX_PRODUCT_NAME_LENGTH) : "";
}

const SIZE_UNITS: Record<string, string> = { l: "L", lt: "L", litro: "L", litros: "L", cl: "cl", ml: "ml", g: "g", gr: "g", grs: "g", kg: "kg", kgs: "kg" };
const SIZE = /^(\d+(?:[.,]\d+)?)\s*(l|lt|litros?|cl|ml|g|grs?|kgs?)$/i;
/** How the goods are packed for the van: "caja 12", "12x", "pack 6". */
const PACKING = /\b(?:caja|cj|cjs|pack|bulto|lote)\.?\s*(?:de\s*)?\d+(?:\s*(?:uds?|unidades|u))?\b\.?|\b\d+\s*(?:uds?|unidades)\b\.?|\b\d+\s*x\s*(?=\d)/gi;

/**
 * "REFRESCO COLA 2L" -> "Refresco cola 2 L": as normalizeProductName(), but the size stays in the name, because "2 L" and
 * "33 cl" of one drink are two products.
 */
export function normalizePackagedName(name: string, brand: string | null): string {
  const clean = collapseSpaces(name.normalize("NFC").replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/[*"“”«»_|]/g, " ").replace(PACKING, " "));
  const brandWords = new Set(foldText(brand ?? "").split(" ").filter((w) => w.length >= 3));
  const words: string[] = [];
  let size: string | null = null;
  const tokens = clean.split(" ").filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const alone = SIZE.exec(tokens[i]);
    const split = /^\d+(?:[.,]\d+)?$/.test(tokens[i]) ? SIZE.exec(`${tokens[i]}${tokens[i + 1] ?? ""}`) : null;
    const found = alone ?? split;
    if (found) {
      size = `${found[1].replace(".", ",")} ${SIZE_UNITS[found[2].toLowerCase()]}`;
      if (!alone) i++;
    } else if (!isNoiseWord(tokens[i], brandWords) || /^docena$/i.test(tokens[i])) words.push(tokens[i].replace(/^[-.,;:/]+|[-,;:/]+$/g, ""));
  }
  while (words.length > 0 && EDGE_STOPWORDS.has(foldText(words[words.length - 1]))) words.pop();
  const text = words.join(" ").replace(/[.,;:-]+$/, "");
  if (!text) return "";
  return truncateWords([sentenceCase(text), size].filter(Boolean).join(" "), MAX_PRODUCT_NAME_LENGTH);
}

/** Lookup of existing product names by accent/case-insensitive key, to reuse their exact spelling. */
export type ExistingNameIndex = ReadonlyMap<string, string>;

export function buildExistingNameIndex(names: readonly string[]): ExistingNameIndex {
  const index = new Map<string, string>();
  for (const n of names) {
    const key = foldText(n);
    if (key && !index.has(key)) index.set(key, n.trim());
  }
  return index;
}

/** Returns the existing product's exact name when `name` is the same product (ignoring case/accents). */
export function resolveExistingName(name: string, index: ExistingNameIndex): string | null {
  const key = foldText(name);
  return key ? (index.get(key) ?? null) : null;
}

// ---------------------------------------------------------------------------
// Sanity checks
// ---------------------------------------------------------------------------

export interface LineFigures {
  productName: string;
  crates: number;
  weightKg: number;
  costPerKg: number;
  lineTotalEur: number | null;
}

/** Crates as printed: a whole number, or one decimal when the AI read a fraction. */
const formatCrateCount = (n: number) => (Number.isInteger(n) ? formatInt(n) : formatCrates(n));

/** Spanish review reasons for implausible extracted values (empty array = looks fine). */
export function reviewReasons(line: LineFigures): string[] {
  const reasons: string[] = [];
  if (line.productName.trim() === "") reasons.push("Nombre de producto vacío.");
  if (!(line.costPerKg > 0) || line.costPerKg > MAX_PLAUSIBLE_COST_PER_KG) {
    reasons.push(`Coste por kg fuera de rango (${formatCostPerKg(line.costPerKg)}; esperado entre 0 y ${formatCostPerKg(MAX_PLAUSIBLE_COST_PER_KG)}).`);
  }
  if (!(line.weightKg > 0)) reasons.push(`Peso total no válido (${formatKg(kgToGrams(line.weightKg))}).`);
  if (line.crates < 1 || !Number.isInteger(line.crates)) reasons.push(`Número de cajas no válido (${formatCrateCount(line.crates)}).`);
  if (line.weightKg > 0 && line.crates >= 1) {
    const kgPerCrate = line.weightKg / line.crates;
    if (kgPerCrate < MIN_KG_PER_CRATE || kgPerCrate > MAX_KG_PER_CRATE) {
      reasons.push(`Peso por caja inusual (${formatKg(kgToGrams(kgPerCrate))}/caja).`);
    }
  }
  if (line.lineTotalEur !== null && line.weightKg > 0 && line.costPerKg >= 0) {
    const expectedCents = toCents(lineTotal(kgToGrams(line.weightKg), line.costPerKg));
    const printedCents = toCents(line.lineTotalEur);
    const toleranceCents = Math.round(Math.abs(printedCents) * LINE_TOTAL_TOLERANCE_RATIO) + LINE_TOTAL_TOLERANCE_CENTS;
    if (Math.abs(expectedCents - printedCents) > toleranceCents) {
      reasons.push(`El importe de la línea (${formatEur(line.lineTotalEur)}) no cuadra con coste × peso (${formatEur(expectedCents / 100)}).`);
    }
  }
  return reasons;
}

// ---------------------------------------------------------------------------
// Line processing
// ---------------------------------------------------------------------------

export interface ProcessedLine {
  raw_product_name: string;
  normalized_product_name: string;
  category_bracket: ExtractedLineItem["category_bracket"];
  brand_on_invoice: string | null;
  crates_bought: number;
  total_weight_grams: number;
  /** €/kg, at most 4 decimals (numeric(10,4)). */
  cost_per_kg: number;
  /** applyMarkup(cost_per_kg, 35) == 35 % markup on the cost with IVA + recargo */
  suggested_retail_price: number;
  line_total_eur: number | null;
  needs_review: boolean;
  review_reasons: string[];
  /** The rate printed on the line when it is one of 4, 10 and 21; null = it says none of them. */
  iva_percent: IvaRate | null;
  /** What the line prints, whatever it is; null = nothing (0 % counts as nothing). */
  iva_printed: number | null;
}

export type LineOutcome = { ok: true; line: ProcessedLine } | { ok: false; productName: string; reason: string };

/**
 * Turns one extracted line into a storable draft line. Lines that the database
 * cannot hold (no name, < 1 crate, no weight, negative or absurd cost) are rejected
 * with a Spanish reason; everything else is kept and flagged for review if odd.
 */
export function processExtractedLine(
  item: ExtractedLineItem,
  existing: ExistingNameIndex,
  extraReasons: readonly string[] = [],
  /** The rate of each product that has one, by its exact name. */
  rates: ReadonlyMap<string, IvaRate> = new Map(),
): LineOutcome {
  // Long printed descriptions (lot, origin, certification codes) are cut at a word boundary.
  const raw = truncateWords(collapseSpaces(item.raw_product_name), INGEST_TEXT_LIMITS.raw_product_name);
  const brand = cleanOptional(item.brand_on_invoice, INGEST_TEXT_LIMITS.brand_on_invoice);
  const fromModel = normalizeProductName(item.normalized_product_name, brand);
  const candidateName = fromModel || normalizeProductName(raw, brand);
  const existingName = candidateName ? resolveExistingName(candidateName, existing) : null;
  // products.name has no length limit; reuse an existing spelling only when the RPC accepts it.
  const name = existingName && existingName.length <= INGEST_TEXT_LIMITS.normalized_product_name ? existingName : candidateName;
  const displayName = name || raw || "(sin nombre)";

  // A packaged line has been taken apart before: here a missing figure is one nobody can read.
  const weightKg = item.total_weight_kg ?? 0;
  const costPerKg = item.cost_per_kg ?? 0;
  const reasons = reviewReasons({
    productName: fromModel,
    crates: item.crates_bought,
    weightKg,
    costPerKg,
    lineTotalEur: item.line_total_eur,
  });

  if (name.length < 2) return { ok: false, productName: displayName, reason: "nombre de producto ilegible" };
  const crates = Math.round(item.crates_bought);
  if (!(crates >= 1)) return { ok: false, productName: displayName, reason: "falta el número de cajas (bultos)" };
  if (crates > MAX_CRATES_PER_LINE) return { ok: false, productName: displayName, reason: "número de cajas fuera de rango" };
  if (!(weightKg > 0) || weightKg > MAX_LINE_WEIGHT_KG) {
    return { ok: false, productName: displayName, reason: "peso total no válido" };
  }
  const grams = kgToGrams(weightKg);
  if (grams < 1) return { ok: false, productName: displayName, reason: "peso total no válido" };
  // Not a review flag: the database refuses such a line, and with it the whole factura.
  if (!isCrateWeight(grams / crates)) {
    const reason = `salen ${formatKg(grams / crates)} por caja y una caja pesa ${CRATE_WEIGHT_RANGE}: revisa cajas y kilos`;
    return { ok: false, productName: displayName, reason };
  }
  if (!(costPerKg >= 0)) return { ok: false, productName: displayName, reason: "coste por kg negativo" };
  const cost = roundHalfUp(costPerKg, 4);
  if (cost > MAX_COST_PER_KG) return { ok: false, productName: displayName, reason: "coste por kg fuera de rango" };
  const printed = item.iva_percent != null && item.iva_percent > 0 && item.iva_percent <= 99.9 ? roundHalfUp(item.iva_percent, 1) : null;
  const said = isIvaRate(printed) ? printed : null;
  // The paper's rate, else the product's own, else what its category keeps. A line whose rate nobody
  // knows is stored without one and the screen shows no price; the 4 here only fills the price column.
  const suggested = applyMarkup(cost, SUGGESTED_MARKUP_PERCENT, said ?? rates.get(name) ?? categoryRate(item.category_bracket) ?? 4);
  if (suggested > MAX_PRICE_PER_KG) return { ok: false, productName: displayName, reason: "precio de venta fuera de rango" };

  const review = [...extraReasons, ...reasons];
  return {
    ok: true,
    line: {
      raw_product_name: raw || name,
      normalized_product_name: name,
      category_bracket: item.category_bracket,
      brand_on_invoice: brand,
      crates_bought: crates,
      total_weight_grams: grams,
      cost_per_kg: cost,
      suggested_retail_price: suggested,
      line_total_eur: item.line_total_eur,
      needs_review: review.length > 0,
      review_reasons: review,
      iva_percent: said,
      iva_printed: printed,
    },
  };
}

// ---------------------------------------------------------------------------
// Packaged goods
// ---------------------------------------------------------------------------

export interface ProcessedUnitLine {
  raw_product_name: string;
  normalized_product_name: string;
  category_bracket: "Envasados";
  brand_on_invoice: string | null;
  crates_bought: number;
  /** null = not printed. */
  units_per_case: number | null;
  line_amount: number;
  /** null while the case size or the rate is not known. */
  suggested_unit_price: number | null;
  needs_review: boolean;
  review_reasons: string[];
  iva_percent: IvaRate | null;
  iva_printed: number | null;
}

/** A line with no weight that says its case or that it is packaged. Fruit and vegetables without kilos stay rejected, as before. */
export function isPackagedLine(item: ExtractedLineItem): boolean {
  return !((item.total_weight_kg ?? 0) > 0) && (item.category_bracket === "Envasados" || (item.category_bracket === "Otros" && item.units_per_case != null));
}

export function processUnitLine(
  item: ExtractedLineItem,
  existing: ExistingNameIndex,
  extraReasons: readonly string[] = [],
  rates: ReadonlyMap<string, IvaRate> = new Map(),
): { ok: true; line: ProcessedUnitLine } | { ok: false; productName: string; reason: string } {
  const raw = truncateWords(collapseSpaces(item.raw_product_name), INGEST_TEXT_LIMITS.raw_product_name);
  const brand = cleanOptional(item.brand_on_invoice, INGEST_TEXT_LIMITS.brand_on_invoice);
  const candidate = normalizePackagedName(item.normalized_product_name, brand) || normalizePackagedName(raw, brand);
  const name = (candidate && resolveExistingName(candidate, existing)) || candidate;
  const displayName = name || raw || "(sin nombre)";
  if (name.length < 2) return { ok: false, productName: displayName, reason: "nombre de producto ilegible" };
  const crates = Math.round(item.crates_bought);
  if (!(crates >= 1)) return { ok: false, productName: displayName, reason: "falta el número de cajas (bultos)" };
  if (crates > MAX_CRATES_PER_LINE) return { ok: false, productName: displayName, reason: "número de cajas fuera de rango" };
  const amount = item.line_total_eur;
  if (amount === null || !(amount >= 0) || amount > 99_999_999) return { ok: false, productName: displayName, reason: "falta el importe de la línea" };
  const size = item.units_per_case != null && Number.isInteger(item.units_per_case) && item.units_per_case >= 1 && item.units_per_case <= 10_000 ? item.units_per_case : null;
  const printed = item.iva_percent != null && item.iva_percent > 0 && item.iva_percent <= 99.9 ? roundHalfUp(item.iva_percent, 1) : null;
  const said = isIvaRate(printed) ? printed : null;
  const rate = said ?? rates.get(name) ?? null;
  const price = size !== null && rate !== null ? applyMarkup(roundHalfUp(amount / (crates * size), 4), SUGGESTED_MARKUP_PERCENT, rate) : null;
  const review = [...extraReasons, ...(size === null ? ["La factura no dice cuántas unidades trae la caja."] : [])];
  return {
    ok: true,
    line: {
      raw_product_name: raw || name,
      normalized_product_name: name,
      category_bracket: "Envasados",
      brand_on_invoice: brand,
      crates_bought: crates,
      units_per_case: size,
      line_amount: roundHalfUp(amount, 2),
      suggested_unit_price: price !== null && price >= 0.01 && price <= MAX_PRICE_PER_KG ? price : null,
      needs_review: review.length > 0,
      review_reasons: review,
      iva_percent: said,
      iva_printed: printed,
    },
  };
}

// ---------------------------------------------------------------------------
// Header normalisation
// ---------------------------------------------------------------------------

const LEGAL_FORM_WORDS: ReadonlySet<string> = new Set([
  "s", "l", "a", "u", "sl", "sa", "slu", "sll", "sal", "slne", "scoop", "coop", "cooperativa", "cb", "sc", "sat", "sociedad", "limitada", "anonima",
]);

/** Merge key for suppliers: "Frutas García, S.L." and "FRUTAS GARCIA SL" -> "frutas garcia". */
export function normalizeSupplierKey(name: string): string {
  const folded = foldText(name);
  const words = folded.split(" ").filter((w) => w && !LEGAL_FORM_WORDS.has(w));
  return words.length > 0 ? words.join(" ") : folded;
}

/** Display form of a supplier name (as printed, single-spaced). */
export function cleanSupplierName(name: string | null): string | null {
  const v = cleanOptional(name, INGEST_TEXT_LIMITS.supplier_name);
  return v ? v.replace(/[,;:]+$/, "").trim() || null : null;
}

const TAX_ID_PATTERNS = [/^[ABCDEFGHJKLMNPQRSUVW]\d{7}[0-9A-J]$/, /^\d{8}[A-Z]$/, /^[XYZ]\d{7}[A-Z]$/];

/** Spanish CIF / NIF / NIE, uppercased without separators; null when it does not look valid. */
export function normalizeTaxId(raw: string | null): string | null {
  if (!raw) return null;
  let v = raw.toUpperCase().replace(/[\s.\-/]/g, "");
  if (v.startsWith("ES") && TAX_ID_PATTERNS.some((p) => p.test(v.slice(2)))) v = v.slice(2);
  return TAX_ID_PATTERNS.some((p) => p.test(v)) ? v : null;
}

/**
 * Leading labels printed before the number ("Factura nº", "Albarán", "Nº", "No.", "Núm.").
 * Word labels need a non-letter after them so real numbers like "NOV-123" survive.
 */
const INVOICE_NUMBER_LABEL = /^\s*(?:N[º°]\.?|NO\.|N[UÚ]M\.|(?:N[UÚ]MERO|FACTURA|ALBAR[AÁ]N)(?![A-ZÁÉÍÓÚÑ]))\s*[:.]?\s*/u;

/** "Nº  A-2024 / 0153" -> "A-2024/0153". Stored this way so re-scans hit the duplicate index. */
export function normalizeInvoiceNumber(raw: string | null): string | null {
  if (!raw) return null;
  let v = raw.toUpperCase();
  for (let i = 0; i < 3; i++) {
    const stripped = v.replace(INVOICE_NUMBER_LABEL, "");
    if (stripped === v) break;
    v = stripped;
  }
  v = sliceUnits(v.replace(/\s+/g, ""), INGEST_TEXT_LIMITS.invoice_number);
  return v.length > 0 ? v : null;
}

/** Accepts a real YYYY-MM-DD date between ~13 months ago and 3 days ahead of `today`; else null. */
export function normalizeInvoiceDate(raw: string | null, today: string): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  const ageDays = daysBetween(raw, today);
  if (ageDays > 400 || daysBetween(today, raw) > 3) return null;
  return raw;
}

// ---------------------------------------------------------------------------
// Multi-page merge
// ---------------------------------------------------------------------------

export interface FileExtraction {
  fileIndex: number;
  fileName: string;
  /** Storage reference of the uploaded original, or null if the upload failed. */
  storageRef: string | null;
  document: InvoiceExtraction;
}

export interface MergedInvoice {
  key: string;
  supplier_name: string;
  supplier_identified: boolean;
  supplier_tax_id: string | null;
  invoice_number: string | null;
  invoice_date: string | null;
  source_files: string[];
  /** Upload positions (0-based) of the files merged into this invoice. */
  file_indexes: number[];
  source_image_paths: string[];
  items: ExtractedLineItem[];
}

function mostFrequent(values: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: string | null = null;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

function supplierOf(doc: InvoiceExtraction): string | null {
  return (
    cleanSupplierName(doc.supplier_name) ??
    mostFrequent(doc.line_items.map((l) => cleanSupplierName(l.supplier_name)).filter((v): v is string => v !== null))
  );
}

/**
 * Groups per-file extractions into invoices by (normalised supplier, invoice number),
 * so a factura photographed page by page becomes one invoice. Files without an invoice
 * number or without a readable supplier are never merged (each is its own invoice):
 * two unidentified headers sharing a number are not evidence of one factura. Order
 * follows the uploads.
 */
export function mergeInvoicePages(extractions: readonly FileExtraction[], today: string): MergedInvoice[] {
  const byKey = new Map<string, MergedInvoice>();
  const sorted = [...extractions].sort((a, b) => a.fileIndex - b.fileIndex);
  for (const ex of sorted) {
    const supplier = supplierOf(ex.document);
    const number = normalizeInvoiceNumber(ex.document.invoice_number);
    const key = supplier && number ? `${normalizeSupplierKey(supplier)}|${number}` : `file:${ex.fileIndex}`;

    let invoice = byKey.get(key);
    if (!invoice) {
      invoice = {
        key,
        supplier_name: supplier ?? UNKNOWN_SUPPLIER_NAME,
        supplier_identified: supplier !== null,
        supplier_tax_id: null,
        invoice_number: number,
        invoice_date: null,
        source_files: [],
        file_indexes: [],
        source_image_paths: [],
        items: [],
      };
      byKey.set(key, invoice);
    }
    invoice.supplier_tax_id ??= normalizeTaxId(ex.document.supplier_tax_id);
    invoice.invoice_date ??= normalizeInvoiceDate(ex.document.invoice_date, today);
    invoice.source_files.push(ex.fileName);
    invoice.file_indexes.push(ex.fileIndex);
    if (ex.storageRef) invoice.source_image_paths.push(ex.storageRef);
    invoice.items.push(...ex.document.line_items);
  }
  return [...byKey.values()];
}
