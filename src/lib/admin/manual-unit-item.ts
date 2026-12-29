import { ManualUnitItemInputSchema, type IvaRate, type ManualUnitItemInput } from "@/lib/contracts";
import { offerSaves, parseDecimalInput, roundHalfUp, toCents, type Offer } from "@/lib/money";
import type { PriceBookRow } from "@/lib/price-book";
import type { Json } from "@/lib/supabase/database.types";
import { emptyCratesByShop } from "./drafts";
import { matchedProduct } from "./manual-item";
import { initPricing, keptPrice, pricingFromInputs, resolvePricing, PRICING_ISSUE_MESSAGES, unitWords, type PricingState } from "./pricing";
import type { CratesByShop } from "./types";

/** "Añadir a mano", "Por unidades": the form, its proposal and what is sent. The category is "Envasados" and is not asked. */

export interface ManualUnitForm {
  productName: string;
  unitsPerCaseInput: string;
  /** What one case costs, as on the invoice. */
  costInput: string;
  crates: CratesByShop;
  supplierName: string;
  chosenIva: IvaRate | null;
  /** "" = not typed: the price is the proposed one. */
  priceInput: string;
  /** "" = not typed. A margin he typed gives the price. */
  markupInput: string;
  /** null = he has set none: the product keeps its own. */
  offer: Offer | null;
  minInput: string;
}

export type ManualUnitField = "product_name" | "units_per_case" | "cost_per_case" | "crates_by_shop" | "iva_percent" | "pricing" | "offer" | "min_units" | "supplier_name";
export type ManualUnitErrors = Partial<Record<ManualUnitField, string>>;

export const initialManualUnitForm = (): ManualUnitForm => ({
  productName: "",
  unitsPerCaseInput: "",
  costInput: "",
  crates: emptyCratesByShop(),
  supplierName: "",
  chosenIva: null,
  priceInput: "",
  markupInput: "",
  offer: null,
  minInput: "",
});

const whole = (raw: string): number | null => (/^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : null);

/** The product of that name, if the shops know it and it is sold by unit. */
export function knownUnitProduct(form: ManualUnitForm, products: readonly PriceBookRow[]): PriceBookRow | undefined {
  const found = matchedProduct({ productName: form.productName, sameAs: null }, products);
  return found?.sold_by === "unit" ? found : undefined;
}

/** The case size typed, or the one the product came in last time; null = ask. */
export function unitsPerCaseOf(form: ManualUnitForm): number | null {
  const n = whole(form.unitsPerCaseInput);
  return n !== null && n >= 1 && n <= 10_000 ? n : null;
}

/** What one unit costs as printed, four decimals; 0 while it cannot be said. */
export function unitCostOf(form: ManualUnitForm): number {
  const perCase = unitsPerCaseOf(form);
  const cost = parseDecimalInput(form.costInput);
  return perCase !== null && cost !== null && cost > 0 ? roundHalfUp(cost / perCase, 4) : 0;
}

export function manualUnitRate(form: ManualUnitForm, products: readonly PriceBookRow[]): IvaRate | null {
  return form.chosenIva ?? knownUnitProduct(form, products)?.iva_percent ?? null;
}

/** The price he typed, else the margin he typed, else the price on sale (keepPrice), else cost + 35 %. */
export function manualUnitPricing(form: ManualUnitForm, products: readonly PriceBookRow[], keepPrice: boolean): PricingState {
  const cost = unitCostOf(form);
  const iva = manualUnitRate(form, products);
  if (form.priceInput !== "") return pricingFromInputs(cost, iva, form.markupInput, form.priceInput, "price");
  if (form.markupInput !== "") return pricingFromInputs(cost, iva, form.markupInput, "", "markup");
  const known = knownUnitProduct(form, products);
  if (keepPrice && known?.is_active && known.unit_price !== null) return keptPrice(cost, iva, known.unit_price);
  // Without a cost there is nothing to propose.
  return cost > 0 ? initPricing(cost, iva) : pricingFromInputs(0, iva, "35", "", "price");
}

export function buildManualUnitInput(form: ManualUnitForm, products: readonly PriceBookRow[] = [], keepPrice = true): { ok: true; input: ManualUnitItemInput } | { ok: false; fieldErrors: ManualUnitErrors } {
  const errors: ManualUnitErrors = {};
  const name = form.productName.trim();
  const known = knownUnitProduct(form, products);
  if (name.length < 2) errors.product_name = "Escribe el nombre del producto (mínimo 2 letras).";
  else if (name.length > 80) errors.product_name = "Máximo 80 caracteres.";
  // Two sizes of one drink are two products: the size stays in the name.
  else if (!known && !/\d|docena/i.test(name)) errors.product_name = `Pon el tamaño en el nombre: ${name} 2 L.`;
  const perCase = unitsPerCaseOf(form);
  if (perCase === null) errors.units_per_case = "Escribe cuántas unidades trae la caja.";
  const cost = parseDecimalInput(form.costInput);
  if (cost === null || cost < 0) errors.cost_per_case = "Introduce lo que cuesta una caja.";
  else if (toCents(cost) / 100 !== cost) errors.cost_per_case = "En euros, dos decimales.";
  const crates = form.crates[1] + form.crates[2] + form.crates[3];
  if (crates < 1) errors.crates_by_shop = "Asigna al menos 1 caja a una tienda.";
  const rate = manualUnitRate(form, products);
  if (rate === null) errors.iva_percent = "Elige el IVA.";
  const pricing = manualUnitPricing(form, products, keepPrice);
  const resolved = resolvePricing(pricing);
  if (!resolved.ok && rate !== null) errors.pricing = resolved.issues.map((i) => unitWords(PRICING_ISSUE_MESSAGES[i])).join(" ");
  if (form.offer && resolved.ok && !offerSaves(resolved.final_retail_price_per_kg, form.offer)) errors.offer = "Esa oferta no ahorra nada con este precio.";
  const min = form.minInput.trim() === "" ? null : whole(form.minInput);
  if (form.minInput.trim() !== "" && (min === null || min > 100_000)) errors.min_units = "Unidades enteras.";
  if (form.supplierName.trim().length > 120) errors.supplier_name = "Máximo 120 caracteres.";
  if (Object.keys(errors).length > 0 || !resolved.ok) return { ok: false, fieldErrors: errors };

  const parsed = ManualUnitItemInputSchema.safeParse({
    sold_by: "unit",
    product_name: known?.name ?? name,
    units_per_case: perCase,
    cost_per_case: cost,
    crates_by_shop: { "1": form.crates[1], "2": form.crates[2], "3": form.crates[3] },
    markup_percent: resolved.markup_percent,
    final_unit_price: resolved.final_retail_price_per_kg,
    is_promo: false,
    supplier_name: form.supplierName.trim() === "" ? null : form.supplierName.trim(),
    ...(form.chosenIva === null ? {} : { iva_percent: form.chosenIva }),
    ...(form.offer === null ? {} : { offer_units: form.offer.units, offer_price: form.offer.price }),
    ...(min === null ? {} : { min_units: min }),
  });
  return parsed.success ? { ok: true, input: parsed.data } : { ok: false, fieldErrors: { product_name: "Valor no válido." } };
}

/** The payload of create_manual_item: keys left out stay out. */
export function toCreateManualUnitPayload(input: ManualUnitItemInput): { [key: string]: Json } {
  const { supplier_name, iva_percent, ...rest } = input;
  return {
    ...rest,
    crates_by_shop: { ...rest.crates_by_shop },
    ...(iva_percent === undefined ? {} : { iva_percent }),
    ...(supplier_name ? { supplier_name } : {}),
  } as { [key: string]: Json };
}
