import { describe, expect, it } from "vitest";
import {
  INGEST_MAX_CRATES_PER_LINE,
  INGEST_MAX_LINE_WEIGHT_GRAMS,
  INGEST_MAX_LINES,
  INGEST_MAX_SOURCE_IMAGES,
  INGEST_TEXT_LIMITS,
} from "@/lib/ai/ingest-limits";
import { MAX_LINES_PER_DOCUMENT } from "@/lib/ai/invoice-extraction";
import { IngestPayloadSchema, type IngestPayload } from "@/lib/ai/invoice-ingest";
import { MAX_PRODUCT_NAME_LENGTH } from "@/lib/ai/invoice-postprocess";
import { MAX_INVOICE_FILES } from "@/lib/ai/parse-invoices";
import { expectRpcError, ingest, migrationFiles, readSql, setupTestDb } from "../sql/helpers";

/**
 * Schema sync between the TS payload of ingest_parsed_invoice and the SQL function:
 * the limits are read from the LAST migration that (re)defines the function, so a
 * migration that changes a limit fails here until src/lib/ai/ingest-limits.ts follows.
 * One over-long value makes the RPC reject the whole factura (INVALID_PAYLOAD).
 */

function ingestFunctionSql(): string {
  const marker = "create or replace function public.ingest_parsed_invoice(";
  const file = migrationFiles()
    .filter((f) => readSql(f).includes(marker))
    .at(-1);
  if (!file) throw new Error("no migration defines public.ingest_parsed_invoice");
  const sql = readSql(file);
  const start = sql.lastIndexOf(marker);
  const end = sql.indexOf("\n$$;", start);
  if (end < 0) throw new Error(`unterminated ingest_parsed_invoice body in ${file}`);
  return sql.slice(start, end);
}

/** `private.jsonb_text(<p_payload|v_line> -> '<field>', <label>, <max>, ...)` -> { field: max }. */
function sqlTextLimits(body: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of body.matchAll(/private\.jsonb_text\(\s*(?:p_payload|v_line)\s*->\s*'(\w+)'\s*,[^,]+,\s*(\d+)\s*[,)]/g)) {
    out[m[1]] = Number(m[2]);
  }
  return out;
}

function sqlIntRange(body: string, field: string): [number, number] {
  const m = new RegExp(`private\\.jsonb_int\\(\\s*v_line\\s*->\\s*'${field}'\\s*,[^,]+,\\s*(\\d+)\\s*,\\s*(\\d+)\\s*[,)]`).exec(body);
  if (!m) throw new Error(`jsonb_int for ${field} not found`);
  return [Number(m[1]), Number(m[2])];
}

const BODY = ingestFunctionSql();

describe("ingest_parsed_invoice limits (TS ↔ migration)", () => {
  it("every text field the SQL validates has the same limit in TS", () => {
    const sql = sqlTextLimits(BODY);
    const { source_image_path: pathMax, ...payloadText } = INGEST_TEXT_LIMITS;
    expect(sql).toEqual(payloadText);
    const arr = /private\.jsonb_text_array\(\s*p_payload\s*->\s*'source_image_paths'\s*,[^,]+,\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(BODY);
    expect(arr && [Number(arr[1]), Number(arr[2])]).toEqual([INGEST_MAX_SOURCE_IMAGES, pathMax]);
  });

  it("line count, crates and grams have the same bounds", () => {
    const lines = /private\.jsonb_array_len\(\s*p_payload\s*->\s*'lines'\s*,[^,]+,\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(BODY);
    expect(lines && [Number(lines[1]), Number(lines[2])]).toEqual([1, INGEST_MAX_LINES]);
    expect(sqlIntRange(BODY, "crates_bought")).toEqual([1, INGEST_MAX_CRATES_PER_LINE]);
    expect(sqlIntRange(BODY, "total_weight_grams")).toEqual([1, INGEST_MAX_LINE_WEIGHT_GRAMS]);
  });

  it("the text-limit regex reads a jsonb_text call", () => {
    expect(sqlTextLimits("private.jsonb_text(v_line -> 'x', v_label || '.x', 42, false)")).toEqual({ x: 42 });
  });

  it("post-processing caps stay within the limits", () => {
    expect(MAX_PRODUCT_NAME_LENGTH).toBeLessThanOrEqual(INGEST_TEXT_LIMITS.normalized_product_name);
    expect(MAX_INVOICE_FILES).toBeLessThanOrEqual(INGEST_MAX_SOURCE_IMAGES);
    expect(MAX_LINES_PER_DOCUMENT).toBeLessThanOrEqual(INGEST_MAX_LINES);
  });
});

// ---------------------------------------------------------------------------
// The payload schema accepts exactly up to each limit
// ---------------------------------------------------------------------------

function payloadAtLimits(over: { field?: keyof typeof INGEST_TEXT_LIMITS } = {}): IngestPayload {
  const text = (field: keyof typeof INGEST_TEXT_LIMITS, fill: string) => fill.repeat(INGEST_TEXT_LIMITS[field] + (over.field === field ? 1 : 0));
  return {
    supplier_name: text("supplier_name", "P"),
    supplier_tax_id: text("supplier_tax_id", "B"),
    invoice_number: text("invoice_number", "7"),
    invoice_date: "2026-12-15",
    source_image_paths: Array.from({ length: INGEST_MAX_SOURCE_IMAGES }, (_, i) => `${i}${text("source_image_path", "s").slice(String(i).length)}`),
    lines: [
      {
        raw_product_name: text("raw_product_name", "R"),
        normalized_product_name: text("normalized_product_name", "n"),
        category_bracket: "Fruta",
        brand_on_invoice: text("brand_on_invoice", "M"),
        crates_bought: INGEST_MAX_CRATES_PER_LINE,
        total_weight_grams: INGEST_MAX_LINE_WEIGHT_GRAMS,
        cost_per_kg: 1.2,
        markup_percent: 35,
        final_retail_price_per_kg: 1.62,
        needs_review: false,
      },
    ],
  };
}

const FIELDS = Object.keys(INGEST_TEXT_LIMITS) as Array<keyof typeof INGEST_TEXT_LIMITS>;

describe("IngestPayloadSchema", () => {
  it("accepts every text field at its limit", () => {
    expect(IngestPayloadSchema.safeParse(payloadAtLimits()).success).toBe(true);
  });

  it.each(FIELDS)("rejects %s one character over its limit", (field) => {
    expect(IngestPayloadSchema.safeParse(payloadAtLimits({ field })).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Round trip through the real function (PGlite)
// ---------------------------------------------------------------------------

describe("ingest_parsed_invoice (real SQL)", () => {
  const db = setupTestDb();
  it("stores a payload with every text field at the TS limit", async () => {
    const result = await ingest(db(), payloadAtLimits());
    expect(result.duplicate).toBe(false);
    expect(result.lines).toHaveLength(1);
  });

  it.each(FIELDS)("raises INVALID_PAYLOAD when %s exceeds the TS limit", async (field) => {
    await expectRpcError(ingest(db(), payloadAtLimits({ field })), "INVALID_PAYLOAD");
  });
});
