/**
 * Limits that RPC `ingest_parsed_invoice` enforces on its payload (the
 * private.jsonb_text / jsonb_text_array / jsonb_array_len / jsonb_int calls of the
 * migration). One value over its limit makes the RPC raise INVALID_PAYLOAD for the
 * whole factura, so post-processing clamps every string to these and the payload
 * schema uses them. tests/ai/ingest-limits.test.ts parses the migration and fails
 * when they drift apart.
 */

/** Maximum characters per text field (SQL counts characters after trimming). */
export const INGEST_TEXT_LIMITS = {
  supplier_name: 120,
  supplier_tax_id: 20,
  invoice_number: 60,
  source_image_path: 512,
  raw_product_name: 200,
  normalized_product_name: 120,
  brand_on_invoice: 120,
} as const;

export const INGEST_MAX_SOURCE_IMAGES = 16;
export const INGEST_MAX_LINES = 200;
export const INGEST_MAX_CRATES_PER_LINE = 10_000;
export const INGEST_MAX_LINE_WEIGHT_GRAMS = 100_000_000;
