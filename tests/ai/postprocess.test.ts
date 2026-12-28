import { describe, expect, it } from "vitest";
import type { ExtractedLineItem } from "@/lib/ai/invoice-extraction";
import { INGEST_TEXT_LIMITS } from "@/lib/ai/ingest-limits";
import {
  buildExistingNameIndex,
  cleanSupplierName,
  normalizeInvoiceDate,
  normalizeInvoiceNumber,
  normalizeProductName,
  normalizeSupplierKey,
  normalizeTaxId,
  processExtractedLine,
  resolveExistingName,
  reviewReasons,
} from "@/lib/ai/invoice-postprocess";
import { cleanOptional, sliceUnits, truncateWords } from "@/lib/ai/text";
import { applyMarkup } from "@/lib/money";

function item(overrides: Partial<ExtractedLineItem> = {}): ExtractedLineItem {
  return {
    supplier_name: "Frutas García S.L.",
    raw_product_name: "TOM. DANIELA CAT.I",
    normalized_product_name: "Tomate daniela",
    category_bracket: "Hortaliza",
    brand_on_invoice: null,
    crates_bought: 5,
    total_weight_kg: 30,
    cost_per_kg: 1.2,
    line_total_eur: 36,
    ...overrides,
  };
}

const noExisting = buildExistingNameIndex([]);

describe("normalizeProductName", () => {
  it("trims, collapses spaces and applies sentence case", () => {
    expect(normalizeProductName("  TOMATE   DANIELA  ", null)).toBe("Tomate daniela");
  });

  it("removes categories, calibres, packaging and parenthesised codes", () => {
    expect(normalizeProductName("Tomate Daniela Cat. I Cal. 3 (caja 6 kg)", null)).toBe("Tomate daniela");
    expect(normalizeProductName("Patata agria malla 5kg", null)).toBe("Patata agria");
    expect(normalizeProductName("Manzana Golden Extra 1ª", null)).toBe("Manzana golden");
    expect(normalizeProductName("Uva blanca de 10 kg", null)).toBe("Uva blanca");
  });

  it("removes the brand printed on the crates", () => {
    expect(normalizeProductName("Kiwi Zespri Gold 30/33", "ZESPRI")).toBe("Kiwi gold");
    expect(normalizeProductName("Naranja Navel Zespri 80/90", "Zespri")).toBe("Naranja navel");
  });

  it("keeps meaningful connectors inside the name and accents", () => {
    expect(normalizeProductName("Plátano de Canarias", null)).toBe("Plátano de canarias");
  });

  it("returns an empty string when only codes remain", () => {
    expect(normalizeProductName("CAL. 3 AA", null)).toBe("");
    expect(normalizeProductName("   ", null)).toBe("");
  });

  it("caps the length at 80 characters on a word boundary", () => {
    const long = normalizeProductName(`Tomate ${"muy ".repeat(40)}rojo`, null);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith(" ")).toBe(false);
  });
});

describe("resolveExistingName", () => {
  const index = buildExistingNameIndex(["Tomate Daniela", "Plátano de Canarias"]);
  it("reuses the exact existing spelling ignoring case and accents", () => {
    expect(resolveExistingName("tomate daniela", index)).toBe("Tomate Daniela");
    expect(resolveExistingName("Platano de canarias", index)).toBe("Plátano de Canarias");
  });
  it("returns null for new products", () => {
    expect(resolveExistingName("Kiwi", index)).toBeNull();
    expect(resolveExistingName("", index)).toBeNull();
  });
});

describe("reviewReasons (sanity checks)", () => {
  const good = { productName: "Tomate daniela", crates: 5, weightKg: 30, costPerKg: 1.2, lineTotalEur: 36 };

  it("accepts a plausible line", () => {
    expect(reviewReasons(good)).toEqual([]);
  });

  it("flags cost <= 0 or > 60 €/kg", () => {
    expect(reviewReasons({ ...good, costPerKg: 0, lineTotalEur: null })).toHaveLength(1);
    expect(reviewReasons({ ...good, costPerKg: 75, lineTotalEur: null })[0]).toMatch(/Coste por kg/);
    expect(reviewReasons({ ...good, costPerKg: 60, lineTotalEur: null })).toEqual([]);
  });

  it("flags weight <= 0", () => {
    expect(reviewReasons({ ...good, weightKg: 0, lineTotalEur: null }).join(" ")).toMatch(/Peso total/);
  });

  it("flags crates < 1 or non-integer", () => {
    expect(reviewReasons({ ...good, crates: 0, lineTotalEur: null }).join(" ")).toMatch(/cajas no válido/);
    expect(reviewReasons({ ...good, crates: 2.5, lineTotalEur: null }).join(" ")).toMatch(/cajas no válido/);
  });

  it("flags kg per crate outside 0.25..40", () => {
    expect(reviewReasons({ ...good, crates: 10, weightKg: 2, lineTotalEur: null }).join(" ")).toMatch(/Peso por caja/);
    expect(reviewReasons({ ...good, crates: 1, weightKg: 45, lineTotalEur: null }).join(" ")).toMatch(/Peso por caja/);
    expect(reviewReasons({ ...good, crates: 1, weightKg: 40, lineTotalEur: null })).toEqual([]);
  });

  it("flags an empty name", () => {
    expect(reviewReasons({ ...good, productName: " " })).toEqual(["Nombre de producto vacío."]);
  });

  it("checks cost × weight against the printed line total with 2 % + 0,05 € tolerance", () => {
    // expected 36,00 €; tolerance = round(2 % of printed) + 5 cents
    expect(reviewReasons({ ...good, lineTotalEur: 36.78 })).toEqual([]); // 78 <= 74 + 5
    expect(reviewReasons({ ...good, lineTotalEur: 36.83 })[0]).toMatch(/no cuadra/); // 83 > 74 + 5
    expect(reviewReasons({ ...good, lineTotalEur: 40 })[0]).toMatch(/36/);
    expect(reviewReasons({ ...good, lineTotalEur: null })).toEqual([]);
  });
});

describe("processExtractedLine", () => {
  it("builds a storable draft line with the 35 % suggested price", () => {
    const out = processExtractedLine(item({ cost_per_kg: 1.23456, total_weight_kg: 12.345, crates_bought: 2, line_total_eur: null }), noExisting);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.line.cost_per_kg).toBe(1.2346);
    expect(out.line.total_weight_grams).toBe(12345);
    expect(out.line.suggested_retail_price).toBe(applyMarkup(1.2346, 35));
    expect(out.line.suggested_retail_price).toBe(1.74);
    expect(out.line.needs_review).toBe(false);
    expect(out.line.review_reasons).toEqual([]);
  });

  it("suggested price is 35 % on the cost with IVA + recargo, half-up", () => {
    for (const [cost, price] of [
      [2, 2.82],
      [0.85, 1.2],
      [1.1, 1.55],
    ] as const) {
      const out = processExtractedLine(item({ cost_per_kg: cost, line_total_eur: null }), noExisting);
      expect(out.ok && out.line.suggested_retail_price).toBe(price);
    }
  });

  it("reuses the exact name of an existing product", () => {
    const out = processExtractedLine(item({ normalized_product_name: "tomate DANIELA" }), buildExistingNameIndex(["Tomate Daniela"]));
    expect(out.ok && out.line.normalized_product_name).toBe("Tomate Daniela");
  });

  it("falls back to the raw description when the model left the name empty, and flags it", () => {
    const out = processExtractedLine(item({ normalized_product_name: "", raw_product_name: "PIMIENTO ROJO CAL. G" }), noExisting);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.line.normalized_product_name).toBe("Pimiento rojo");
    expect(out.line.needs_review).toBe(true);
    expect(out.line.review_reasons).toContain("Nombre de producto vacío.");
  });

  it("rounds non-integer crates but flags the line for review", () => {
    const out = processExtractedLine(item({ crates_bought: 2.5, total_weight_kg: 15, line_total_eur: null }), noExisting);
    expect(out.ok && out.line.crates_bought).toBe(3);
    expect(out.ok && out.line.needs_review).toBe(true);
  });

  it("flags implausible but storable values instead of fixing them", () => {
    const out = processExtractedLine(item({ cost_per_kg: 75, line_total_eur: null }), noExisting);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.line.cost_per_kg).toBe(75);
    expect(out.line.needs_review).toBe(true);
  });

  it("adds invoice-level reasons (e.g. unknown supplier)", () => {
    const out = processExtractedLine(item(), noExisting, ["Proveedor no identificado en el documento."]);
    expect(out.ok && out.line.review_reasons).toEqual(["Proveedor no identificado en el documento."]);
  });

  it("cuts a long printed description to the RPC limit at a word boundary", () => {
    const raw = `NARANJA NAVEL ${"LOTE 2026/12 ORIGEN VALENCIA GLOBALGAP ".repeat(8)}`;
    expect(raw.length).toBeGreaterThan(INGEST_TEXT_LIMITS.raw_product_name);
    const out = processExtractedLine(item({ raw_product_name: raw, normalized_product_name: "Naranja navel" }), noExisting);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.line.raw_product_name.length).toBeLessThanOrEqual(INGEST_TEXT_LIMITS.raw_product_name);
    expect(raw.startsWith(`${out.line.raw_product_name} `)).toBe(true);
  });

  it("clamps the brand and never reuses an existing name the RPC would reject", () => {
    // Same comparison key as "Tomate" (punctuation is ignored), but longer than the RPC accepts.
    const longExisting = `Tomate ${"·".repeat(INGEST_TEXT_LIMITS.normalized_product_name)}`;
    const out = processExtractedLine(
      item({ normalized_product_name: "TOMATE", brand_on_invoice: "B".repeat(300) }),
      buildExistingNameIndex([longExisting]),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.line.brand_on_invoice?.length).toBe(INGEST_TEXT_LIMITS.brand_on_invoice);
    expect(out.line.normalized_product_name).toBe("Tomate");
  });

  it("rejects a line whose crates would weigh nothing a crate can, saying the weight", () => {
    expect(processExtractedLine(item({ crates_bought: 10, total_weight_kg: 0.9 }), noExisting)).toMatchObject({
      ok: false,
      reason: "salen 0,090 kg por caja y una caja pesa entre 0,1 y 500 kg: revisa cajas y kilos",
    });
    expect(processExtractedLine(item({ crates_bought: 1, total_weight_kg: 600 }), noExisting)).toMatchObject({ ok: false, reason: expect.stringMatching(/600,000 kg por caja/) });
    expect(processExtractedLine(item({ crates_bought: 8, total_weight_kg: 1, line_total_eur: null }), noExisting)).toMatchObject({ ok: true });
  });

  it("rejects lines the database cannot hold", () => {
    expect(processExtractedLine(item({ crates_bought: 0 }), noExisting)).toMatchObject({ ok: false, reason: expect.stringMatching(/cajas/) });
    expect(processExtractedLine(item({ total_weight_kg: 0 }), noExisting)).toMatchObject({ ok: false, reason: expect.stringMatching(/peso/) });
    expect(processExtractedLine(item({ cost_per_kg: -1 }), noExisting)).toMatchObject({ ok: false, reason: expect.stringMatching(/negativo/) });
    expect(processExtractedLine(item({ cost_per_kg: 900 }), noExisting)).toMatchObject({ ok: false });
    expect(processExtractedLine(item({ normalized_product_name: "", raw_product_name: "" }), noExisting)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/nombre/),
    });
  });
});

describe("header normalisation", () => {
  it("normalizeTaxId accepts CIF/NIF/NIE and strips separators and the ES prefix", () => {
    expect(normalizeTaxId("b-50.123.456")).toBe("B50123456");
    expect(normalizeTaxId("ESB50123456")).toBe("B50123456");
    expect(normalizeTaxId("12345678z")).toBe("12345678Z");
    expect(normalizeTaxId("X1234567L")).toBe("X1234567L");
    expect(normalizeTaxId("hello")).toBeNull();
    expect(normalizeTaxId(null)).toBeNull();
  });

  it("normalizeInvoiceNumber strips labels and spaces, keeps the number intact", () => {
    expect(normalizeInvoiceNumber("Nº A-2024 / 0153")).toBe("A-2024/0153");
    expect(normalizeInvoiceNumber("Factura nº 123")).toBe("123");
    expect(normalizeInvoiceNumber("f-12")).toBe("F-12");
    expect(normalizeInvoiceNumber("NOV-123")).toBe("NOV-123");
    expect(normalizeInvoiceNumber("   ")).toBeNull();
    expect(normalizeInvoiceNumber(`ALB ${"1234567890 ".repeat(8)}`)).toHaveLength(INGEST_TEXT_LIMITS.invoice_number);
    expect(normalizeInvoiceNumber(null)).toBeNull();
  });

  it("normalizeInvoiceDate keeps real, recent dates only", () => {
    const today = "2026-12-16";
    expect(normalizeInvoiceDate("2026-12-14", today)).toBe("2026-12-14");
    expect(normalizeInvoiceDate("2026-12-18", today)).toBe("2026-12-18");
    expect(normalizeInvoiceDate("2026-12-25", today)).toBeNull();
    expect(normalizeInvoiceDate("2026-02-30", today)).toBeNull();
    expect(normalizeInvoiceDate("14/12/2026", today)).toBeNull();
    expect(normalizeInvoiceDate("2020-01-01", today)).toBeNull();
    expect(normalizeInvoiceDate(null, today)).toBeNull();
  });

  it("cleanSupplierName keeps the printed name within the RPC limit", () => {
    expect(cleanSupplierName("  Frutas  García, S.L.,  ")).toBe("Frutas García, S.L.");
    expect(cleanSupplierName("F".repeat(500))).toHaveLength(INGEST_TEXT_LIMITS.supplier_name);
    expect(cleanSupplierName("  ")).toBeNull();
  });

  it("normalizeSupplierKey ignores case, accents, punctuation and legal forms", () => {
    expect(normalizeSupplierKey("Frutas García, S.L.")).toBe("frutas garcia");
    expect(normalizeSupplierKey("FRUTAS GARCIA SL")).toBe("frutas garcia");
    expect(normalizeSupplierKey("Hnos. Pérez S.A.U.")).toBe("hnos perez");
  });
});

describe("text clamping", () => {
  it("never leaves half of a surrogate pair at the cut", () => {
    expect(sliceUnits("ab🍊cd", 3)).toBe("ab");
    expect(sliceUnits("ab🍊cd", 4)).toBe("ab🍊");
    expect(sliceUnits("abc", 10)).toBe("abc");
    expect(truncateWords("🍊".repeat(10), 5)).toBe("🍊🍊");
    expect(cleanOptional("  a   🍊  ", 3)).toBe("a");
    expect(cleanOptional("   ", 3)).toBeNull();
    expect(cleanOptional(null)).toBeNull();
  });
});

describe("the IVA rate on a line (CDN, C5 and C6)", () => {
  const rates = new Map([["Licor de caña", 21 as const]]);
  const line = (over: Partial<Parameters<typeof processExtractedLine>[0]>) => {
    const out = processExtractedLine(item({ normalized_product_name: "Licor de caña", category_bracket: "Otros", cost_per_kg: 1, line_total_eur: null, ...over }), buildExistingNameIndex([...rates.keys()]), [], rates);
    if (!out.ok) throw new Error(out.reason);
    return out.line;
  };

  it("prices a product known at 21 % at 21 % when nothing is printed", () => {
    expect(line({})).toMatchObject({ suggested_retail_price: 1.7, iva_percent: null, iva_printed: null, needs_review: false });
  });

  it("keeps what the paper says beside the rate, and sends only 4, 10, 21 or null", () => {
    expect(line({ iva_percent: 10 })).toMatchObject({ iva_percent: 10, iva_printed: 10, suggested_retail_price: 1.5 });
    expect(line({ iva_percent: 5 })).toMatchObject({ iva_percent: null, iva_printed: 5, suggested_retail_price: 1.7 });
    expect(line({ iva_percent: 0 })).toMatchObject({ iva_percent: null, iva_printed: null });
  });
});
