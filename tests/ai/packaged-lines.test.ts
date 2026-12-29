import { describe, expect, it } from "vitest";
import { INVOICE_UNIT_JSON_SCHEMA, InvoiceUnitExtractionSchema, INVOICE_EXTRACTION_JSON_SCHEMA, type ExtractedLineItem } from "@/lib/ai/invoice-extraction";
import { buildIngestPayload, IngestPayloadSchema } from "@/lib/ai/invoice-ingest";
import { isPackagedLine, mergeInvoicePages, normalizePackagedName, normalizeProductName, processUnitLine } from "@/lib/ai/invoice-postprocess";

const item: ExtractedLineItem = {
  supplier_name: "Proveedor",
  raw_product_name: "REFRESCO COLA 2L",
  normalized_product_name: "Refresco cola 2L",
  category_bracket: "Envasados",
  brand_on_invoice: null,
  crates_bought: 3,
  total_weight_kg: 0,
  cost_per_kg: 0,
  line_total_eur: 36,
  iva_percent: 21,
  units_per_case: null,
};

describe("reading packaged goods", () => {
  it("keeps the size in the name, so that two sizes are two products", () => {
    expect(normalizePackagedName("REFRESCO COLA 2L", null)).toBe("Refresco cola 2 L");
    expect(normalizePackagedName("REFRESCO COLA 33CL", null)).toBe("Refresco cola 33 cl");
    expect(normalizePackagedName("CAJA 12 JUDIAS 400GR (LOTE 3)", null)).toBe("Judias 400 g");
    expect(normalizeProductName("TOM. DANIELA CAL.3", null)).toBe("Tom. daniela");
  });

  it("is a line without a weight that is a case or is Envasados; a weighed one is as before", () => {
    expect(isPackagedLine(item)).toBe(true);
    expect(isPackagedLine({ ...item, category_bracket: "Otros", units_per_case: 6, total_weight_kg: null })).toBe(true);
    expect(isPackagedLine({ ...item, category_bracket: "Fruta", total_weight_kg: 0, units_per_case: null })).toBe(false);
    expect(isPackagedLine({ ...item, total_weight_kg: 12 })).toBe(false);
  });

  it("never guesses the case size: it is left to ask, and flagged", () => {
    const out = processUnitLine(item, new Map());
    expect(out.ok && out.line).toMatchObject({ units_per_case: null, line_amount: 36, needs_review: true, suggested_unit_price: null, iva_percent: 21 });
  });

  it("proposes 35 % on the cost of a unit, and sends the line without a weight", () => {
    const out = processUnitLine({ ...item, units_per_case: 12 }, new Map());
    expect(out.ok && out.line.suggested_unit_price).toBe(1.7);
    if (!out.ok) return;
    const [invoice] = mergeInvoicePages([{ fileIndex: 0, fileName: "a.jpg", storageRef: null, document: { is_invoice_document: true, readable: true, unreadable_reason: "none", supplier_name: "Proveedor", supplier_tax_id: null, invoice_number: "1", invoice_date: null, line_items: [item] } }], "2026-12-29");
    const payload = IngestPayloadSchema.parse(buildIngestPayload(invoice, [out.line]));
    expect(payload.lines[0]).toMatchObject({ category_bracket: "Envasados", units_per_case: 12, line_amount: 36, final_unit_price: 1.7, crates_bought: 3 });
    expect(payload.lines[0]).not.toHaveProperty("total_weight_grams");
  });

  it("refuses a line that says neither cases nor what it cost", () => {
    expect(processUnitLine({ ...item, line_total_eur: null }, new Map())).toMatchObject({ ok: false, reason: "falta el importe de la línea" });
  });

  it("asks the model for it only where packaged goods are used", () => {
    expect(Object.keys(INVOICE_EXTRACTION_JSON_SCHEMA.properties!.line_items.items!.properties!)).not.toContain("units_per_case");
    expect(Object.keys(INVOICE_UNIT_JSON_SCHEMA.properties!.line_items.items!.properties!)).toContain("units_per_case");
    expect(InvoiceUnitExtractionSchema.shape.line_items).toBeDefined();
  });
});
