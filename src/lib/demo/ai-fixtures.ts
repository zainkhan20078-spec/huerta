/**
 * Canned, Gemini-shaped AI outputs for demo mode without GEMINI_API_KEY, served by
 * ./ai-responder.ts in place of the Gemini API.
 *
 * Field names mirror the AI module's Gemini contracts (src/lib/ai/invoice-extraction.ts
 * InvoiceExtractionSchema and src/lib/ai/crate-analysis.ts CrateAnalysisSchema): the
 * "nothing wrong" reason is the enum value "none" there, so it is "none" here as well.
 * Deterministic apart from the invoice number, which must be unique per call so that
 * re-running the demo never trips the (supplier, invoice_number) duplicate detection.
 */

export type DemoAiCategory = "Fruta" | "Verdura" | "Hortaliza" | "Otros";

export interface DemoInvoiceLineItem {
  supplier_name: string | null;
  raw_product_name: string;
  normalized_product_name: string;
  category_bracket: DemoAiCategory;
  brand_on_invoice: string | null;
  crates_bought: number;
  total_weight_kg: number;
  cost_per_kg: number;
  line_total_eur: number | null;
}

export interface DemoInvoiceExtraction {
  is_invoice_document: true;
  readable: true;
  unreadable_reason: "none";
  supplier_name: string;
  supplier_tax_id: string;
  invoice_number: string;
  invoice_date: string;
  line_items: DemoInvoiceLineItem[];
}

export interface DemoCrateCandidate {
  invoice_line_id: string;
  product_name: string;
  brand_name: string | null;
  remaining: number;
}

export interface DemoCrateAnalysis {
  photo_usable: true;
  unusable_reason: "none";
  detected_crate_count: number;
  detected_crate_brand: string | null;
  detected_produce: string | null;
  matched_invoice_line_id: string | null;
  confidence_score: number;
  produce_box_2d: [number, number, number, number];
}

interface ProductProfile {
  category: DemoAiCategory;
  crateKg: number;
  costPerKg: number;
  rawName: string;
}

/** Profiles for the seed catalogue (supabase/seed.sql). Nuts map to "Otros": the AI enum has no "Frutos Secos". */
const PROFILES: Record<string, ProductProfile> = {
  naranja: { category: "Fruta", crateKg: 15, costPerKg: 0.95, rawName: "NARANJA NAVEL CAL.3" },
  mandarina: { category: "Fruta", crateKg: 10, costPerKg: 1.35, rawName: "MANDARINA CLEMENULES" },
  "manzana golden": { category: "Fruta", crateKg: 13, costPerKg: 1.2, rawName: "MANZANA GOLDEN 75/80" },
  "pera conferencia": { category: "Fruta", crateKg: 12, costPerKg: 1.3, rawName: "PERA CONFERENCIA EXTRA" },
  "plátano de canarias": { category: "Fruta", crateKg: 18, costPerKg: 1.6, rawName: "PLATANO CANARIAS IGP" },
  "uva blanca": { category: "Fruta", crateKg: 5, costPerKg: 2.1, rawName: "UVA BLANCA S/SEMILLA" },
  kiwi: { category: "Fruta", crateKg: 10, costPerKg: 2.3, rawName: "KIWI HAYWARD" },
  fresa: { category: "Fruta", crateKg: 2, costPerKg: 3.1, rawName: "FRESA HUELVA 250G" },
  limón: { category: "Fruta", crateKg: 15, costPerKg: 1.15, rawName: "LIMON PRIMOFIORI" },
  lechuga: { category: "Verdura", crateKg: 8, costPerKg: 1.05, rawName: "LECHUGA ROMANA" },
  espinaca: { category: "Verdura", crateKg: 4, costPerKg: 2.0, rawName: "ESPINACA HOJA" },
  acelga: { category: "Verdura", crateKg: 8, costPerKg: 1.0, rawName: "ACELGA" },
  brócoli: { category: "Verdura", crateKg: 6, costPerKg: 1.7, rawName: "BROCOLI" },
  "tomate daniela": { category: "Hortaliza", crateKg: 6, costPerKg: 1.35, rawName: "TOMATE DANIELA G" },
  "tomate rosa de barbastro": { category: "Hortaliza", crateKg: 5, costPerKg: 2.9, rawName: "TOMATE ROSA BARBASTRO" },
  "pimiento rojo": { category: "Hortaliza", crateKg: 5, costPerKg: 1.7, rawName: "PIMIENTO ROJO CALIFORNIA" },
  cebolla: { category: "Hortaliza", crateKg: 20, costPerKg: 0.6, rawName: "CEBOLLA GRANO ORO" },
  patata: { category: "Hortaliza", crateKg: 25, costPerKg: 0.45, rawName: "PATATA AGRIA LAVADA" },
  calabacín: { category: "Hortaliza", crateKg: 8, costPerKg: 1.0, rawName: "CALABACIN VERDE" },
  zanahoria: { category: "Hortaliza", crateKg: 10, costPerKg: 0.55, rawName: "ZANAHORIA" },
  "almendra marcona": { category: "Otros", crateKg: 5, costPerKg: 9.8, rawName: "ALMENDRA MARCONA REPELADA" },
  nuez: { category: "Otros", crateKg: 5, costPerKg: 4.9, rawName: "NUEZ CALIFORNIA" },
  "aceituna empeltre": { category: "Otros", crateKg: 5, costPerKg: 3.9, rawName: "ACEITUNA EMPELTRE" },
  "caqui persimon": { category: "Fruta", crateKg: 5, costPerKg: 1.25, rawName: "CAQUI PERSIMON" },
};

const FALLBACK_PRODUCTS = ["Naranja", "Mandarina", "Manzana Golden", "Lechuga", "Tomate Daniela", "Patata", "Cebolla", "Kiwi"];

/** A product the seed does not know, so the demo also shows the "new product" path. */
export const NEW_PRODUCT = { name: "Granada Mollar", profile: { category: "Fruta", crateKg: 6, costPerKg: 1.9, rawName: "GRANADA MOLLAR ELCHE" } } as const;

const SUPPLIERS = [
  { name: "Frutas Demo del Ebro S.L.", taxId: "B00000001", brands: ["Ebro Fresh", "Huerta del Ebro", null] },
  { name: "Frutas Ficticias del Moncayo S.L.", taxId: "B00000002", brands: ["Moncayo", "Sol de Aragón", null] },
] as const;

let invoiceCounter = 0;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function profileFor(name: string): ProductProfile {
  const known = PROFILES[name.trim().toLowerCase()];
  if (known) return known;
  const lower = stripAccents(name.toLowerCase());
  const category: DemoAiCategory = /lechuga|espinaca|acelga|col|brocoli|puerro|verdura/.test(lower)
    ? "Verdura"
    : /tomate|pimiento|cebolla|patata|calabacin|zanahoria|pepino|berenjena/.test(lower)
      ? "Hortaliza"
      : /almendra|nuez|aceituna|avellana|pistacho/.test(lower)
        ? "Otros"
        : "Fruta";
  return { category, crateKg: 10, costPerKg: 1.4, rawName: stripAccents(name).toUpperCase() };
}

function madridDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * One realistic factura with 4–6 lines drawn from `knownProductNames` (seed names when empty).
 * `seed` (the scan's size in bytes in the demo) selects the supplier and rotates the product
 * selection; one seed in three also adds a product the catalogue does not know yet.
 */
export function demoInvoiceExtraction(
  seed: number,
  knownProductNames: readonly string[],
  options: { now?: Date; sequence?: number } = {},
): DemoInvoiceExtraction {
  const index = Math.max(0, Math.trunc(seed));
  const sequence = options.sequence ?? ++invoiceCounter;
  const now = options.now ?? new Date();
  const supplier = SUPPLIERS[index % SUPPLIERS.length];

  const pool = [...new Set(knownProductNames.map((n) => n.trim()).filter((n) => n.length > 0))];
  const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  // Top up a short catalogue so there are always enough distinct products for 4–6 lines.
  const names = pool.length >= 6 ? pool : [...pool, ...FALLBACK_PRODUCTS.filter((f) => !pool.some((p) => sameName(p, f)))];
  const lineCount = 4 + ((index + sequence) % 3);
  const includeNew = index % 3 === 2 && !names.some((n) => sameName(n, NEW_PRODUCT.name));
  const fromCatalogue = includeNew ? lineCount - 1 : lineCount;
  const start = (index * 3 + sequence) % names.length;

  const chosen: { name: string; profile: ProductProfile }[] = [];
  for (let i = 0; i < fromCatalogue; i++) {
    const name = names[(start + i) % names.length];
    chosen.push({ name, profile: profileFor(name) });
  }
  if (includeNew) chosen.push({ name: NEW_PRODUCT.name, profile: NEW_PRODUCT.profile });

  const line_items = chosen.map(({ name, profile }, i): DemoInvoiceLineItem => {
    const crates = 2 + ((index + i * 3 + sequence) % 7);
    const totalKg = round2(crates * profile.crateKg);
    const cost = round2(profile.costPerKg * (1 + (((index + i) % 5) - 2) * 0.03));
    return {
      supplier_name: supplier.name,
      raw_product_name: `${profile.rawName} ${profile.crateKg}KG`,
      normalized_product_name: name,
      category_bracket: profile.category,
      brand_on_invoice: supplier.brands[(index + i) % supplier.brands.length],
      crates_bought: crates,
      total_weight_kg: totalKg,
      cost_per_kg: cost,
      line_total_eur: round2(totalKg * cost),
    };
  });

  const stamp = now.toISOString().replace(/\D/g, "").slice(2, 14); // yyMMddHHmmss (UTC)
  return {
    is_invoice_document: true,
    readable: true,
    unreadable_reason: "none",
    supplier_name: supplier.name,
    supplier_tax_id: supplier.taxId,
    invoice_number: `DEMO-${stamp}-${String(sequence).padStart(3, "0")}-${index}`,
    invoice_date: madridDate(now),
    line_items,
  };
}

/**
 * Crate-photo analysis: picks a candidate with remaining crates deterministically from the
 * image size and reports 1..remaining crates of it.
 */
export function demoCrateAnalysis(candidates: readonly DemoCrateCandidate[], imageByteLength: number): DemoCrateAnalysis {
  const size = Math.max(0, Math.trunc(imageByteLength));
  const eligible = candidates.filter((c) => Number.isFinite(c.remaining) && c.remaining >= 1);
  const box: [number, number, number, number] = [200, 150, 800, 850];
  if (eligible.length === 0) {
    return {
      photo_usable: true,
      unusable_reason: "none",
      detected_crate_count: 1,
      detected_crate_brand: null,
      detected_produce: null,
      matched_invoice_line_id: null,
      confidence_score: 0.35,
      produce_box_2d: box,
    };
  }
  const pick = eligible[size % eligible.length];
  const remaining = Math.floor(pick.remaining);
  return {
    photo_usable: true,
    unusable_reason: "none",
    detected_crate_count: 1 + (Math.floor(size / 7) % remaining),
    detected_crate_brand: pick.brand_name,
    detected_produce: pick.product_name,
    matched_invoice_line_id: pick.invoice_line_id,
    confidence_score: round2(0.78 + (size % 17) / 100),
    produce_box_2d: box,
  };
}
