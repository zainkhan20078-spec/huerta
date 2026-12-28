import { ManualItemInputSchema, type CategoryBracket, type IvaRate, type ManualItemInput } from "@/lib/contracts";
import type { PriceBookRow } from "@/lib/price-book";
import { searchText } from "@/lib/day-close/view";
import type { Json } from "@/lib/supabase/database.types";
import { CRATE_WEIGHT_RANGE, isCrateWeight } from "@/lib/crates";
import { formatKg, kgToGrams, MAX_COST_PER_KG, parseDecimalInput } from "@/lib/money";
import { emptyCratesByShop } from "./drafts";
import { initPricing, keptPrice, PRICING_ISSUE_MESSAGES, resolvePricing, withCost, withIva, type PricingState } from "./pricing";
import { categoryRate } from "./rates";
import type { CratesByShop } from "./types";

/**
 * "Añadir a mano": form model, client-side validation with Spanish messages and
 * the server-side schema. The same ManualItemFormSchema runs on the client (UX) and
 * in the createManualItem server action (trust).
 */

const MAX_TOTAL_WEIGHT_KG = 100_000;
const CRATE_KG_MESSAGE = `Una caja pesa ${CRATE_WEIGHT_RANGE} (o déjalo vacío).`;

/** ManualItemInputSchema + cross-field rules the database also enforces (≥ 1 crate, a crate weight that makes sense). */
export const ManualItemFormSchema = ManualItemInputSchema.superRefine((v, ctx) => {
  const crates = v.crates_by_shop["1"] + v.crates_by_shop["2"] + v.crates_by_shop["3"];
  if (crates < 1) ctx.addIssue({ code: "custom", path: ["crates_by_shop"], message: "Asigna al menos 1 caja a una tienda." });
  if (kgToGrams(v.total_weight_kg) < 1) ctx.addIssue({ code: "custom", path: ["total_weight_kg"], message: "El peso total debe ser de al menos 1 g." });
  if (v.crate_weight_kg !== null && !isCrateWeight(kgToGrams(v.crate_weight_kg))) {
    ctx.addIssue({ code: "custom", path: ["crate_weight_kg"], message: CRATE_KG_MESSAGE });
  }
  // What the delivery's crates weigh on average: stored on the invoice line.
  const perCrate = kgToGrams(v.total_weight_kg) / crates;
  if (crates >= 1 && !isCrateWeight(perCrate)) {
    const message = `Salen ${formatKg(perCrate)} por caja y una caja pesa ${CRATE_WEIGHT_RANGE}: revisa el peso total o las cajas.`;
    ctx.addIssue({ code: "custom", path: ["total_weight_kg"], message });
  }
});

export type ManualItemField =
  | "product_name"
  | "category_bracket"
  | "cost_per_kg"
  | "total_weight_kg"
  | "crate_weight_kg"
  | "crates_by_shop"
  | "pricing"
  | "iva_percent"
  | "is_promo"
  | "supplier_name";

export type ManualItemFieldErrors = Partial<Record<ManualItemField, string>>;

export interface ManualItemForm {
  productName: string;
  category: CategoryBracket;
  costInput: string;
  totalWeightInput: string;
  crateWeightInput: string;
  crates: CratesByShop;
  pricing: PricingState;
  isPromo: boolean;
  supplierName: string;
  /** The rate he tapped; null = he has not. */
  chosenIva: IvaRate | null;
  /** He has set the price or OFERTA himself: the form no longer proposes them. */
  priced: boolean;
}

export function initialManualItemForm(): ManualItemForm {
  return {
    productName: "",
    category: "Fruta",
    costInput: "",
    totalWeightInput: "",
    crateWeightInput: "",
    crates: emptyCratesByShop(),
    pricing: initPricing(0, categoryRate("Fruta")),
    isPromo: false,
    supplierName: "",
    chosenIva: null,
    priced: false,
  };
}

const sameName = (name: string) => searchText(name.trim().replace(/\s+/g, " "));

/** The product he is typing, when the shops already know it. */
export function knownProduct(name: string, products: readonly PriceBookRow[]): PriceBookRow | undefined {
  const needle = sameName(name);
  return needle === "" ? undefined : products.find((p) => sameName(p.name) === needle);
}

/** The rate the form counts with: the one tapped, else the product's, else what its category keeps. null = ask. */
export function manualRate(form: ManualItemForm, products: readonly PriceBookRow[]): IvaRate | null {
  const known = knownProduct(form.productName, products);
  if (form.chosenIva !== null) return form.chosenIva;
  return known ? known.iva_percent : categoryRate(form.category);
}

/** The rate is shown only where it may not be 4 %. */
export function asksRate(form: ManualItemForm, products: readonly PriceBookRow[]): boolean {
  const rate = knownProduct(form.productName, products)?.iva_percent;
  return categoryRate(form.category) === null || (rate !== undefined && rate !== null && rate !== 4);
}

/**
 * The price the form proposes while he has not set one: with `keepPrice`, what is on sale keeps its
 * price and OFERTA mark (DECISIONS 40); else cost + 35 %. A price he set follows cost and rate.
 */
export function syncManual(form: ManualItemForm, products: readonly PriceBookRow[], keepPrice: boolean): ManualItemForm {
  const cost = parseDecimalInput(form.costInput);
  const c = cost !== null && cost > 0 ? cost : 0;
  const rate = manualRate(form, products);
  if (form.priced) return { ...form, pricing: withCost(withIva(form.pricing, rate), c) };
  const known = knownProduct(form.productName, products);
  const current = keepPrice && known?.is_active && known.sold_by === "weight" ? known.price_per_kg : null;
  if (current === null || current === undefined) return { ...form, pricing: initPricing(c, rate), isPromo: false };
  return { ...form, pricing: keptPrice(c, rate, current), isPromo: known?.is_promo ?? false };
}

/** Cost typed: keep the raw text and re-sync the price/markup pair against the new cost. */
export function setManualCost(form: ManualItemForm, raw: string): ManualItemForm {
  const cost = parseDecimalInput(raw);
  return { ...form, costInput: raw, pricing: withCost(form.pricing, cost !== null && cost > 0 ? cost : 0) };
}

function decimalsOf(raw: string): number {
  const m = /[.,](\d*)$/.exec(raw.trim());
  return m ? m[1].length : 0;
}

const FIELD_FALLBACK = "Valor no válido.";

/** Form -> validated ManualItemInput, or Spanish per-field errors. */
export function buildManualItemInput(form: ManualItemForm, products: readonly PriceBookRow[] = []): { ok: true; input: ManualItemInput } | { ok: false; fieldErrors: ManualItemFieldErrors } {
  const errors: ManualItemFieldErrors = {};

  const productName = form.productName.trim();
  if (productName.length < 2) errors.product_name = "Escribe el nombre del producto (mínimo 2 letras).";
  else if (productName.length > 80) errors.product_name = "Máximo 80 caracteres.";

  const cost = parseDecimalInput(form.costInput);
  if (cost === null) errors.cost_per_kg = "Introduce el coste en €/kg.";
  else if (cost < 0) errors.cost_per_kg = "El coste no puede ser negativo.";
  else if (cost > MAX_COST_PER_KG) errors.cost_per_kg = "Coste máximo 999,9999 €/kg.";
  else if (decimalsOf(form.costInput) > 4) errors.cost_per_kg = "Máximo 4 decimales.";

  const totalWeight = parseDecimalInput(form.totalWeightInput);
  if (totalWeight === null || totalWeight <= 0) errors.total_weight_kg = "Introduce el peso total en kg.";
  else if (totalWeight > MAX_TOTAL_WEIGHT_KG) errors.total_weight_kg = "Peso máximo 100.000 kg.";

  let crateWeight: number | null = null;
  if (form.crateWeightInput.trim() !== "") {
    crateWeight = parseDecimalInput(form.crateWeightInput);
    if (crateWeight === null || crateWeight <= 0) errors.crate_weight_kg = "Peso por caja no válido (o déjalo vacío).";
    else if (!isCrateWeight(kgToGrams(crateWeight))) errors.crate_weight_kg = CRATE_KG_MESSAGE;
  }

  const rate = manualRate(form, products);
  if (rate === null) errors.iva_percent = "Elige el IVA.";
  const pricing = resolvePricing(withCost(withIva(form.pricing, rate), cost !== null && cost > 0 ? cost : 0));
  if (!pricing.ok && rate !== null) errors.pricing = pricing.issues.map((i) => PRICING_ISSUE_MESSAGES[i]).join(" ");

  const supplierName = form.supplierName.trim();
  if (supplierName.length > 120) errors.supplier_name = "Máximo 120 caracteres.";

  if (Object.keys(errors).length > 0 || !pricing.ok) return { ok: false, fieldErrors: errors };

  const candidate = {
    product_name: productName,
    category_bracket: form.category,
    cost_per_kg: cost,
    total_weight_kg: totalWeight,
    crate_weight_kg: crateWeight,
    crates_by_shop: { "1": form.crates[1], "2": form.crates[2], "3": form.crates[3] },
    markup_percent: pricing.markup_percent,
    final_retail_price_per_kg: pricing.final_retail_price_per_kg,
    is_promo: form.isPromo,
    supplier_name: supplierName === "" ? null : supplierName,
    // Only when he chose it: a form that sends its default would turn a product at 21 % into one at 4 %.
    ...(form.chosenIva === null ? {} : { iva_percent: form.chosenIva }),
  };
  const parsed = ManualItemFormSchema.safeParse(candidate);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrorsFromIssues(parsed.error.issues) };
  return { ok: true, input: parsed.data };
}

const KNOWN_FIELDS: ReadonlySet<string> = new Set<ManualItemField>([
  "product_name",
  "category_bracket",
  "cost_per_kg",
  "total_weight_kg",
  "crate_weight_kg",
  "crates_by_shop",
  "iva_percent",
  "is_promo",
  "supplier_name",
]);

function isManualItemField(key: string): key is ManualItemField {
  return KNOWN_FIELDS.has(key);
}

/** Maps Zod issues (server or client) to per-field messages; custom messages are already Spanish. */
export function fieldErrorsFromIssues(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string; code: string }>): ManualItemFieldErrors {
  const out: ManualItemFieldErrors = {};
  for (const issue of issues) {
    const head = String(issue.path[0] ?? "");
    const field: ManualItemField = head === "markup_percent" || head === "final_retail_price_per_kg" ? "pricing" : isManualItemField(head) ? head : "product_name";
    if (out[field]) continue;
    out[field] = issue.code === "custom" ? issue.message : FIELD_FALLBACK;
  }
  return out;
}

/** ManualItemInput (kg) -> create_manual_item payload (integer grams, optional keys omitted). */
export function toCreateManualItemPayload(input: ManualItemInput): { [key: string]: Json } {
  const payload: { [key: string]: Json } = {
    product_name: input.product_name,
    category_bracket: input.category_bracket,
    cost_per_kg: input.cost_per_kg,
    total_weight_grams: kgToGrams(input.total_weight_kg),
    crates_by_shop: { "1": input.crates_by_shop["1"], "2": input.crates_by_shop["2"], "3": input.crates_by_shop["3"] },
    markup_percent: input.markup_percent,
    final_retail_price_per_kg: input.final_retail_price_per_kg,
    is_promo: input.is_promo,
  };
  // Left out: not asked, so the product keeps its own rate.
  if (input.iva_percent !== undefined) payload.iva_percent = input.iva_percent;
  if (input.crate_weight_kg !== null) payload.crate_weight_grams = kgToGrams(input.crate_weight_kg);
  if (input.supplier_name !== null && input.supplier_name !== "") payload.supplier_name = input.supplier_name;
  return payload;
}
