import { z } from "zod";
import { AiCategoryBracketSchema, CostPerKgSchema, MarkupPercentSchema, ParsedInvoiceLineSchema, PricePerKgSchema, UnitPriceSchema, UnitsPerCaseSchema, UuidSchema } from "../contracts";
import {
  INGEST_MAX_CRATES_PER_LINE,
  INGEST_MAX_LINE_WEIGHT_GRAMS,
  INGEST_MAX_LINES,
  INGEST_MAX_SOURCE_IMAGES,
  INGEST_TEXT_LIMITS as L,
} from "./ingest-limits";
import type { MergedInvoice, ProcessedLine, ProcessedUnitLine } from "./invoice-postprocess";
import { SUGGESTED_MARKUP_PERCENT } from "./invoice-postprocess";
import { foldText } from "./text";

/**
 * Wire contract of RPC `ingest_parsed_invoice(p_payload jsonb)` (ARCHITECTURE.md §3.5).
 * The payload is validated before the call and the jsonb result after it. Its limits
 * are the SQL ones (./ingest-limits.ts), so a payload that passes here is not rejected there.
 */

export const IngestLineSchema = z.object({
  raw_product_name: z.string().max(L.raw_product_name),
  normalized_product_name: z.string().trim().min(2).max(L.normalized_product_name),
  category_bracket: AiCategoryBracketSchema,
  brand_on_invoice: z.string().max(L.brand_on_invoice).nullable(),
  crates_bought: z.number().int().min(1).max(INGEST_MAX_CRATES_PER_LINE),
  total_weight_grams: z.number().int().positive().max(INGEST_MAX_LINE_WEIGHT_GRAMS),
  cost_per_kg: CostPerKgSchema,
  markup_percent: MarkupPercentSchema,
  final_retail_price_per_kg: PricePerKgSchema,
  needs_review: z.boolean(),
  iva_percent: ParsedInvoiceLineSchema.shape.iva_percent,
  iva_printed: ParsedInvoiceLineSchema.shape.iva_printed,
});

/** A line without a weight: ingest_parsed_invoice makes it goods by the case, in "Envasados". */
export const IngestUnitLineSchema = IngestLineSchema.omit({ total_weight_grams: true, cost_per_kg: true, final_retail_price_per_kg: true }).extend({
  /** null = the paper does not say: "Revisar", and the product's own case if it has one. */
  units_per_case: UnitsPerCaseSchema.nullable(),
  line_amount: z.number().min(0).max(99_999_999.99),
  final_unit_price: UnitPriceSchema.nullable().optional(),
});

export const IngestPayloadSchema = z.object({
  supplier_name: z.string().trim().min(1).max(L.supplier_name),
  supplier_tax_id: z.string().max(L.supplier_tax_id).nullable(),
  invoice_number: z.string().max(L.invoice_number).nullable(),
  invoice_date: z.iso.date().nullable(),
  source_image_paths: z.array(z.string().min(1).max(L.source_image_path)).max(INGEST_MAX_SOURCE_IMAGES),
  lines: z
    .array(z.union([IngestLineSchema, IngestUnitLineSchema]))
    .min(1)
    .max(INGEST_MAX_LINES),
});
export type IngestPayload = z.infer<typeof IngestPayloadSchema>;

export const IngestResultSchema = z.object({
  invoice_id: UuidSchema,
  duplicate: z.boolean(),
  lines: z.array(
    z.object({
      invoice_line_id: UuidSchema,
      product_id: UuidSchema,
      product_name: z.string(),
      needs_review: z.boolean(),
    }),
  ),
});
export type IngestResult = z.infer<typeof IngestResultSchema>;

export function buildIngestPayload(invoice: MergedInvoice, lines: ReadonlyArray<ProcessedLine | ProcessedUnitLine>): IngestPayload {
  return {
    supplier_name: invoice.supplier_name,
    supplier_tax_id: invoice.supplier_tax_id,
    // Always sent: ingest_parsed_invoice ignores it when the supplier resolves to the shared
    // placeholder, but keeps it (and the re-scan check) when the CIF matched a real supplier.
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date,
    source_image_paths: invoice.source_image_paths,
    lines: lines.map((l) => ("line_amount" in l ? unitPayload(l) : {
      raw_product_name: l.raw_product_name,
      normalized_product_name: l.normalized_product_name,
      category_bracket: l.category_bracket,
      brand_on_invoice: l.brand_on_invoice,
      crates_bought: l.crates_bought,
      total_weight_grams: l.total_weight_grams,
      cost_per_kg: l.cost_per_kg,
      markup_percent: SUGGESTED_MARKUP_PERCENT,
      final_retail_price_per_kg: l.suggested_retail_price,
      needs_review: l.needs_review,
      // Always sent: null = asked and the paper does not say, so the product keeps its own rate.
      iva_percent: l.iva_percent,
      iva_printed: l.iva_printed,
    })),
  };
}

/** Without a weight: ingest_parsed_invoice makes it goods by the case. */
function unitPayload(l: ProcessedUnitLine): z.infer<typeof IngestUnitLineSchema> {
  return {
    raw_product_name: l.raw_product_name,
    normalized_product_name: l.normalized_product_name,
    category_bracket: l.category_bracket,
    brand_on_invoice: l.brand_on_invoice,
    crates_bought: l.crates_bought,
    units_per_case: l.units_per_case,
    line_amount: l.line_amount,
    final_unit_price: l.suggested_unit_price,
    markup_percent: SUGGESTED_MARKUP_PERCENT,
    needs_review: l.needs_review,
    iva_percent: l.iva_percent,
    iva_printed: l.iva_printed,
  };
}

/**
 * A re-scanned factura (duplicate:true) stores nothing: the lines it already holds are
 * `stored`. Returns the scanned lines with no stored counterpart (same product name,
 * ignoring case and accents, counted as a multiset), i.e. the lines that were NOT saved.
 */
export function scannedLinesNotStored<T extends Pick<ProcessedLine, "normalized_product_name">>(scanned: readonly T[], stored: IngestResult["lines"]): T[] {
  const available = new Map<string, number>();
  for (const s of stored) {
    const key = foldText(s.product_name);
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  return scanned.filter((line) => {
    const key = foldText(line.normalized_product_name);
    const left = available.get(key) ?? 0;
    if (left === 0) return true;
    available.set(key, left - 1);
    return false;
  });
}
