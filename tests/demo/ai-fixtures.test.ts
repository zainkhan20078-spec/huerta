import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildCrateUserPrompt, CRATE_ANALYSIS_JSON_SCHEMA, CRATE_SYSTEM_INSTRUCTION, CrateAnalysisSchema } from "@/lib/ai/crate-analysis";
import { assertAiConfigured, generateStructured } from "@/lib/ai/gemini";
import { objectSchema } from "@/lib/ai/gemini-schema";
import { buildInvoiceUserPrompt, INVOICE_EXTRACTION_JSON_SCHEMA, INVOICE_SYSTEM_INSTRUCTION, InvoiceExtractionSchema } from "@/lib/ai/invoice-extraction";
import { demoCrateAnalysis, demoInvoiceExtraction, type DemoCrateCandidate } from "@/lib/demo/ai-fixtures";
import { isDemoAi } from "@/lib/demo/config";

const SEED_NAMES = ["Naranja", "Mandarina", "Manzana Golden", "Pera Conferencia", "Lechuga", "Tomate Daniela", "Patata", "Almendra Marcona", "Nuez"];
const NOW = new Date("2026-12-16T23:30:00Z");

describe("demoInvoiceExtraction", () => {
  it("produces a valid Gemini-shaped extraction with 4-6 lines", () => {
    for (let fileIndex = 0; fileIndex < 9; fileIndex++) {
      const result = demoInvoiceExtraction(fileIndex, SEED_NAMES, { now: NOW, sequence: fileIndex + 1 });
      expect(InvoiceExtractionSchema.safeParse(result).success).toBe(true);
      expect(result.line_items.length).toBeGreaterThanOrEqual(4);
      expect(result.line_items.length).toBeLessThanOrEqual(6);
      const names = result.line_items.map((l) => l.normalized_product_name);
      expect(new Set(names).size).toBe(names.length);
      for (const line of result.line_items) {
        expect(line.crates_bought).toBeGreaterThan(0);
        expect(line.total_weight_kg).toBeGreaterThan(0);
        expect(line.cost_per_kg).toBeGreaterThan(0);
        expect(line.line_total_eur).toBeCloseTo(line.total_weight_kg * line.cost_per_kg, 1);
        expect(line.supplier_name).toBe(result.supplier_name);
      }
    }
  });

  it("uses the seed suppliers, Madrid dates, AI categories only and unique invoice numbers", () => {
    const a = demoInvoiceExtraction(0, SEED_NAMES, { now: NOW, sequence: 1 });
    const b = demoInvoiceExtraction(1, SEED_NAMES, { now: NOW, sequence: 2 });
    expect(a.supplier_tax_id).toBe("B00000001");
    expect(b.supplier_tax_id).toBe("B00000002");
    expect(a.invoice_date).toBe("2026-12-17"); // 23:30 UTC is already the next day in Madrid
    expect(a.invoice_number).not.toBe(b.invoice_number);
    expect(demoInvoiceExtraction(0, SEED_NAMES).invoice_number).not.toBe(demoInvoiceExtraction(0, SEED_NAMES).invoice_number);

    const withNuts = demoInvoiceExtraction(2, ["Almendra Marcona", "Nuez", "Aceituna Empeltre"], { now: NOW, sequence: 3 });
    const nut = withNuts.line_items.find((l) => l.normalized_product_name === "Nuez");
    expect(nut?.category_bracket).toBe("Otros");
  });

  it("is deterministic for a fixed clock and sequence, and copes with an empty catalogue", () => {
    expect(demoInvoiceExtraction(4, SEED_NAMES, { now: NOW, sequence: 7 })).toEqual(demoInvoiceExtraction(4, SEED_NAMES, { now: NOW, sequence: 7 }));
    const empty = demoInvoiceExtraction(0, [], { now: NOW, sequence: 1 });
    expect(InvoiceExtractionSchema.safeParse(empty).success).toBe(true);
    expect(empty.line_items.length).toBeGreaterThanOrEqual(4);
  });

  it("adds a product the catalogue does not know on every third file", () => {
    const third = demoInvoiceExtraction(2, SEED_NAMES, { now: NOW, sequence: 1 });
    expect(third.line_items.some((l) => !SEED_NAMES.includes(l.normalized_product_name))).toBe(true);
  });
});

describe("demoCrateAnalysis", () => {
  const candidates: DemoCrateCandidate[] = [
    { invoice_line_id: "line-1", product_name: "Naranja", brand_name: "Ebro Fresh", remaining: 0 },
    { invoice_line_id: "line-2", product_name: "Manzana Golden", brand_name: null, remaining: 3 },
    { invoice_line_id: "line-3", product_name: "Lechuga", brand_name: "Moncayo", remaining: 5 },
  ];

  it("matches a candidate with remaining crates and never exceeds what is left", () => {
    for (let size = 1000; size < 1100; size++) {
      const result = demoCrateAnalysis(candidates, size);
      expect(CrateAnalysisSchema.safeParse(result).success).toBe(true);
      const match = candidates.find((c) => c.invoice_line_id === result.matched_invoice_line_id);
      expect(match).toBeDefined();
      expect(match?.remaining).toBeGreaterThan(0);
      expect(result.detected_crate_count).toBeGreaterThanOrEqual(1);
      expect(result.detected_crate_count).toBeLessThanOrEqual(match?.remaining ?? 0);
      expect(result.detected_produce).toBe(match?.product_name);
      expect(result.confidence_score).toBeGreaterThanOrEqual(0.78);
      expect(result.confidence_score).toBeLessThanOrEqual(0.94);
    }
  });

  it("is deterministic and handles no eligible candidates", () => {
    expect(demoCrateAnalysis(candidates, 123456)).toEqual(demoCrateAnalysis(candidates, 123456));
    const none = demoCrateAnalysis([candidates[0]], 5000);
    expect(CrateAnalysisSchema.safeParse(none).success).toBe(true);
    expect(none.matched_invoice_line_id).toBeNull();
    expect(demoCrateAnalysis([], 0).matched_invoice_line_id).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Wiring: generateStructured answers from the fixtures in demo mode without a key
// ---------------------------------------------------------------------------

describe("demo AI in place of Gemini (generateStructured)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function demoWithoutKey(nodeEnv = "development") {
    vi.stubEnv("DEMO_MODE", "1");
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.stubEnv("GEMINI_API_KEY", "");
  }

  /** An attached file of `bytes` bytes, as the AI orchestrators send it. */
  const file = (bytes: number) => ({ inlineData: { mimeType: "image/jpeg", data: Buffer.alloc(bytes).toString("base64") } });

  const invoiceRequest = (bytes: number) => ({
    label: "invoice#1",
    parts: [file(bytes), { text: buildInvoiceUserPrompt(SEED_NAMES) }],
    jsonSchema: INVOICE_EXTRACTION_JSON_SCHEMA,
    zodSchema: InvoiceExtractionSchema,
    systemInstruction: INVOICE_SYSTEM_INSTRUCTION,
  });

  it("answers the factura scan with a canned factura built from the catalogue names in the prompt", async () => {
    demoWithoutKey();
    expect(isDemoAi()).toBe(true);
    expect(() => assertAiConfigured()).not.toThrow();

    // 4 bytes: seed 4 -> the first supplier and no product outside the catalogue.
    const result = await generateStructured(invoiceRequest(4));
    expect(result.supplier_tax_id).toBe("B00000001");
    expect(result.line_items.length).toBeGreaterThanOrEqual(4);
    expect(result.line_items.length).toBeLessThanOrEqual(6);
    expect(result.line_items.filter((l) => !SEED_NAMES.includes(l.normalized_product_name))).toEqual([]);
  });

  it("answers the crate photo with one of the candidate lines of the prompt", async () => {
    demoWithoutKey();
    const prompt = [
      { id: "line-1", product: "Naranja", brand: "Ebro Fresh", category: "Fruta", remaining_crates: 0 },
      { id: "line-2", product: "Manzana Golden", brand: null, category: "Fruta", remaining_crates: 3 },
      { id: "line-3", product: "Lechuga", brand: "Moncayo", category: "Verdura", remaining_crates: 5 },
    ];
    const result = await generateStructured({
      label: "crate-photo",
      parts: [file(1000), { text: buildCrateUserPrompt(prompt) }],
      jsonSchema: CRATE_ANALYSIS_JSON_SCHEMA,
      zodSchema: CrateAnalysisSchema,
      systemInstruction: CRATE_SYSTEM_INSTRUCTION,
    });
    const candidates: DemoCrateCandidate[] = prompt.map((c) => ({ invoice_line_id: c.id, product_name: c.product, brand_name: c.brand, remaining: c.remaining_crates }));
    expect(result).toEqual(demoCrateAnalysis(candidates, 1000));
    expect(["line-2", "line-3"]).toContain(result.matched_invoice_line_id);
  });

  it("refuses a request it has no canned answer for", async () => {
    demoWithoutKey();
    const other = { label: "other", parts: [{ text: "?" }], jsonSchema: objectSchema({}), zodSchema: z.object({}), systemInstruction: "" };
    await expect(generateStructured(other)).rejects.toMatchObject({ code: "AI_NOT_CONFIGURED" });
  });

  it("is never on in production, nor when GEMINI_API_KEY is set", async () => {
    demoWithoutKey("production");
    expect(isDemoAi()).toBe(false);
    expect(() => assertAiConfigured()).toThrow(expect.objectContaining({ code: "AI_NOT_CONFIGURED" }));
    await expect(generateStructured(invoiceRequest(4))).rejects.toMatchObject({ code: "AI_NOT_CONFIGURED" });

    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("GEMINI_API_KEY", "a-real-key");
    expect(isDemoAi()).toBe(false);
  });
});
