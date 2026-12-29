import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { buildIngestPayload, IngestPayloadSchema, scannedLinesNotStored, type IngestResult } from "@/lib/ai/invoice-ingest";
import { ingestParsedInvoice } from "@/lib/ai/repository";
import type { ServiceClient } from "@/lib/supabase/server";
import { UNKNOWN_SUPPLIER_NAME, type MergedInvoice, type ProcessedLine } from "@/lib/ai/invoice-postprocess";

function processed(name: string): ProcessedLine {
  return {
    raw_product_name: name.toUpperCase(),
    normalized_product_name: name,
    category_bracket: "Fruta",
    brand_on_invoice: null,
    crates_bought: 2,
    total_weight_grams: 20_000,
    cost_per_kg: 1,
    suggested_retail_price: 1.35,
    line_total_eur: 20,
    needs_review: false,
    review_reasons: [],
    iva_percent: null,
    iva_printed: null,
  };
}

function stored(...names: string[]): IngestResult["lines"] {
  return names.map((product_name) => ({ invoice_line_id: randomUUID(), product_id: randomUUID(), product_name, needs_review: false }));
}

function merged(overrides: Partial<MergedInvoice>): MergedInvoice {
  return {
    key: "k",
    supplier_name: "Frutas García",
    supplier_identified: true,
    supplier_tax_id: null,
    invoice_number: "125",
    invoice_date: "2026-12-15",
    source_files: ["a.jpg"],
    file_indexes: [0],
    source_image_paths: [],
    items: [],
    ...overrides,
  };
}

describe("scannedLinesNotStored", () => {
  it("matches by product name ignoring case and accents, as a multiset", () => {
    const scanned = [processed("Plátano de Canarias"), processed("Naranja navel"), processed("Naranja navel"), processed("Uva blanca")];
    const notSaved = scannedLinesNotStored(scanned, stored("PLATANO DE CANARIAS", "Naranja navel"));
    expect(notSaved.map((l) => l.normalized_product_name)).toEqual(["Naranja navel", "Uva blanca"]);
  });

  it("is empty for an identical re-scan and lists everything when nothing matches", () => {
    expect(scannedLinesNotStored([processed("Kiwi")], stored("Kiwi"))).toEqual([]);
    expect(scannedLinesNotStored([processed("Kiwi")], stored())).toHaveLength(1);
  });
});

describe("buildIngestPayload", () => {
  it("sends the invoice number of an identified supplier", () => {
    const payload = buildIngestPayload(merged({}), [processed("Kiwi")]);
    expect(payload.invoice_number).toBe("125");
    expect(IngestPayloadSchema.safeParse(payload).success).toBe(true);
  });

  it("keeps the number of a header identified only by its CIF (the DB decides on re-scans)", () => {
    const payload = buildIngestPayload(merged({ supplier_name: UNKNOWN_SUPPLIER_NAME, supplier_identified: false, supplier_tax_id: "B50123456" }), [processed("Kiwi")]);
    expect(payload.supplier_name).toBe(UNKNOWN_SUPPLIER_NAME);
    expect(payload.invoice_number).toBe("125");
  });
});

describe("ingestParsedInvoice", () => {
  it("refuses a payload the RPC would reject, before calling it, with a Spanish message", async () => {
    const rpc = vi.fn();
    const client = { rpc } as unknown as ServiceClient; // only rpc() would be used
    const payload = buildIngestPayload(merged({}), [{ ...processed("Kiwi"), crates_bought: 0 }]);
    await expect(ingestParsedInvoice(client, payload)).rejects.toMatchObject({
      name: "ValidationError",
      code: "VALIDATION_ERROR",
      message: "Los datos leídos de la factura no son válidos para guardarla. Revísala y vuelve a escanearla.",
      fieldErrors: { "lines.0.crates_bought": [expect.any(String)] },
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});
