import type { z } from "zod";
import { PublishItemSchema, PublishUnitItemSchema, type IvaRate, type PublishUnitItem } from "@/lib/contracts";
import {
  applyMarkup,
  DEFAULT_MARKUP_PERCENT,
  formatPercentWhole,
  formatPriceNumber,
  grossMarginPercent,
  LOW_MARKUP_THRESHOLD_PERCENT,
  markupFromPrice,
  MAX_MARKUP_PERCENT,
  MAX_PRICE_PER_KG,
  MIN_MARKUP_PERCENT,
  parseDecimalInput,
  roundHalfUp,
  toCents,
  trueCost,
  type Offer,
} from "@/lib/money";

/**
 * Bi-directional "Markup %" <-> "Final Retail Price (€/kg)" sync model for one card.
 *
 * - The field being edited keeps its raw text exactly as typed (no reformatting
 *   while typing => no cursor jumps); only the *other* field is rewritten.
 * - `source` records which field drives the pair. The final price is the source
 *   of truth for publishing; the markup is informational (clamped to numeric(5,2)).
 * - Comma or dot decimals are accepted (parseDecimalInput).
 * - All arithmetic goes through src/lib/money.ts (integer sub-units, half-up).
 * - `cost` is the printed (ex tax) supplier cost; money.ts adds IVA + recargo to it, at the product's
 *   own rate `iva`. A rate nobody has said is null: there is then no margin and no price to publish.
 */

/** `price_was`: the price the screen saw, null for a product without one. A line whose product has another is skipped. */
export type PublishItem = (z.infer<typeof PublishItemSchema> | PublishUnitItem) & { price_was: number | null };
/** Goods by unit: the case, and the offer and minimum only where he set them. */
export interface UnitTerms {
  unitsPerCase: number | null;
  offer?: Offer | null;
  min?: number | null;
}
export type PricingSource = "markup" | "price";

export interface PricingState {
  /** Supplier cost €/kg as printed, ex tax (>= 0). */
  readonly cost: number;
  /** The product's rate; null = nobody has said it. Never assumed. */
  readonly iva: IvaRate | null;
  readonly markupInput: string;
  readonly priceInput: string;
  /** Parsed markup % (2 decimals), null when the field is empty/unparseable or undefined (cost 0). */
  readonly markup: number | null;
  /** Parsed/derived retail €/kg (2 decimals), null when the field is empty/unparseable. */
  readonly price: number | null;
  readonly source: PricingSource;
}

export type PricingIssue = "MARKUP_REQUIRED" | "MARKUP_OUT_OF_RANGE" | "PRICE_REQUIRED" | "PRICE_NOT_POSITIVE" | "PRICE_TOO_HIGH" | "IVA_MISSING" | "CASE_SIZE_MISSING" | "OFFER_DEARER" | "INVALID_LINE";
/** The same sentences for goods sold by unit. */
export const unitWords = (message: string): string => message.replace("€/kg", "€/ud");

export const PRICING_ISSUE_MESSAGES: Record<PricingIssue, string> = {
  MARKUP_REQUIRED: "Introduce el margen (%).",
  MARKUP_OUT_OF_RANGE: "El margen debe estar entre -99,99 % y 999,99 %.",
  PRICE_REQUIRED: "Introduce el precio de venta (€/kg).",
  PRICE_NOT_POSITIVE: "El precio de venta debe ser mayor que 0.",
  PRICE_TOO_HIGH: "El precio máximo es 999,99 €/kg.",
  IVA_MISSING: "Falta el IVA.",
  CASE_SIZE_MISSING: "Falta cuántas unidades trae la caja.",
  OFFER_DEARER: "La oferta sale más cara que las unidades sueltas.",
  INVALID_LINE: "Línea de factura no válida. Actualiza la pantalla.",
};

// ---------------------------------------------------------------------------
// Input text formatting (es-ES decimal comma, no grouping: it must re-parse)
// ---------------------------------------------------------------------------

function toInputText(value: number, decimals: number, trimZeros: boolean): string {
  const fixed = roundHalfUp(value, decimals).toFixed(decimals);
  const text = trimZeros ? fixed.replace(/\.?0+$/, "") : fixed;
  return (text === "-0" ? "0" : minus(text)).replace(".", ",");
}

/** A negative figure is written with a real minus, "−". */
export function minus(text: string): string {
  return text.replace("-", "−");
}

/** 35 -> "35", 35.5 -> "35,5", 17.65 -> "17,65" */
export function formatMarkupInput(markup: number): string {
  return toInputText(markup, 2, true);
}

/** 2.7 -> "2,70" */
export function formatPriceInput(price: number): string {
  return toInputText(price, 2, false);
}

function safeCost(cost: number): number {
  return Number.isFinite(cost) && cost > 0 ? cost : 0;
}

export function isMarkupInRange(markup: number): boolean {
  return markup >= MIN_MARKUP_PERCENT && markup <= MAX_MARKUP_PERCENT;
}

function parseRounded(raw: string): number | null {
  const n = parseDecimalInput(raw.replace("−", "-"));
  return n === null ? null : roundHalfUp(n, 2);
}

// ---------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------

/**
 * Initial state for a card. With no saved values: default 35 % markup.
 * When the saved price is exactly what the saved markup produces, the markup drives;
 * otherwise the saved price was set by hand and is kept, with the markup derived from it.
 */
export function initPricing(cost: number, iva: IvaRate | null, saved?: { markup?: number | null; price?: number | null }): PricingState {
  const c = safeCost(cost);
  const markup = saved?.markup ?? DEFAULT_MARKUP_PERCENT;
  const fromMarkup = iva !== null && isMarkupInRange(markup) ? applyMarkup(c, markup, iva) : null;
  const price = saved?.price ?? fromMarkup;

  if (price === null) {
    return { cost: c, iva, markup, price: null, markupInput: formatMarkupInput(markup), priceInput: "", source: "markup" };
  }
  if (fromMarkup !== null && toCents(price) === toCents(fromMarkup)) {
    return { cost: c, iva, markup, price: fromMarkup, markupInput: formatMarkupInput(markup), priceInput: formatPriceInput(fromMarkup), source: "markup" };
  }
  return keptPrice(c, iva, price);
}

/** The price is given (typed before, or the one the shops have): it drives and the markup follows. */
export function keptPrice(cost: number, iva: IvaRate | null, price: number): PricingState {
  const c = safeCost(cost);
  const p = roundHalfUp(price, 2);
  const derived = iva === null ? null : markupFromPrice(c, p, iva);
  return { cost: c, iva, price: p, markup: derived, markupInput: derived === null ? "" : formatMarkupInput(derived), priceInput: formatPriceInput(p), source: "price" };
}

/**
 * Rebuilds a state from persisted raw inputs (client edit store). Because every
 * operation keeps both texts in sync with the parsed values, parsing them back
 * reproduces the exact state. The field that does not drive is recomputed, so an
 * edit stored under an older cost formula or rate cannot show a stale pair.
 */
export function pricingFromInputs(cost: number, iva: IvaRate | null, markupInput: string, priceInput: string, source: PricingSource): PricingState {
  return syncDerived({ cost: safeCost(cost), iva, markupInput, priceInput, markup: parseRounded(markupInput), price: parseRounded(priceInput), source });
}

/** Keeps whatever the owner drives (markup or price) and recomputes the other from the cost. */
function syncDerived(state: PricingState): PricingState {
  if (state.iva === null) return state;
  if (state.source === "markup") {
    if (state.markup === null || !isMarkupInRange(state.markup)) return state;
    const price = applyMarkup(state.cost, state.markup, state.iva);
    return price === state.price ? state : { ...state, price, priceInput: formatPriceInput(price) };
  }
  if (state.price === null || state.price < 0) return state;
  const markup = markupFromPrice(state.cost, state.price, state.iva);
  return markup === state.markup ? state : { ...state, markup, markupInput: markup === null ? "" : formatMarkupInput(markup) };
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

/** The owner typed in "Markup %": keep the raw text, recompute the price. */
export function setMarkup(state: PricingState, raw: string): PricingState {
  const markup = parseRounded(raw);
  if (markup === null || !isMarkupInRange(markup)) {
    // Invalid/empty: keep the last price on screen; validatePricing() reports the problem.
    return { ...state, markupInput: raw, markup, source: "markup" };
  }
  if (state.iva === null) return { ...state, markupInput: raw, markup, source: "markup" };
  const price = applyMarkup(state.cost, markup, state.iva);
  return { ...state, markupInput: raw, markup, price, priceInput: formatPriceInput(price), source: "markup" };
}

/** The owner typed in "Final Retail Price (€/kg)": keep the raw text, recompute the live markup. */
export function setPrice(state: PricingState, raw: string): PricingState {
  const price = parseRounded(raw);
  if (price === null || price < 0) {
    return { ...state, priceInput: raw, price, source: "price" };
  }
  if (state.iva === null) return { ...state, priceInput: raw, price, source: "price" };
  const markup = markupFromPrice(state.cost, price, state.iva);
  return { ...state, priceInput: raw, price, markup, markupInput: markup === null ? "" : formatMarkupInput(markup), source: "price" };
}

/** Quick-tap pill ("20% Promo", "35% Standard", "50% Premium"). */
export function applyPreset(state: PricingState, markupPercent: number): PricingState {
  return setMarkup(state, formatMarkupInput(markupPercent));
}

/**
 * Cost changed (manual form, or the server cost differs from the cost an edit was made
 * against): keep whatever the owner drives (markup or price) and recompute the other.
 */
export function withCost(state: PricingState, cost: number): PricingState {
  const c = safeCost(cost);
  return c === state.cost ? state : syncDerived({ ...state, cost: c });
}

/** The rate was chosen: a margin keeps the margin and the price follows, a price stays and the margin follows. */
export function withIva(state: PricingState, iva: IvaRate | null): PricingState {
  return iva === state.iva ? state : syncDerived({ ...state, iva });
}

/** On blur: rewrite the markup text canonically ("35," -> "35") when it parses. */
export function normalizeMarkupInput(state: PricingState): PricingState {
  if (state.markup === null) return state;
  const text = formatMarkupInput(state.markup);
  return text === state.markupInput ? state : { ...state, markupInput: text };
}

/** On blur: rewrite the price text canonically ("2.7" -> "2,70") when it parses. */
export function normalizePriceInput(state: PricingState): PricingState {
  if (state.price === null || state.price < 0) return state;
  const text = formatPriceInput(state.price);
  return text === state.priceInput ? state : { ...state, priceInput: text };
}

// ---------------------------------------------------------------------------
// Derived flags & validation
// ---------------------------------------------------------------------------

/** Markup below 15 % renders red (spec: "turning red if margin drops below 15%"). */
export function isLowMarkup(state: PricingState): boolean {
  return state.markup !== null && state.markup < LOW_MARKUP_THRESHOLD_PERCENT;
}

export function isPresetActive(state: PricingState, markupPercent: number): boolean {
  return state.markup !== null && toCents(state.markup) === toCents(markupPercent);
}

/** Gross margin on the selling price, e.g. 35 % markup -> 25,93 %. */
export function pricingGrossMargin(state: PricingState): number | null {
  return state.price === null || state.iva === null ? null : grossMarginPercent(state.cost, state.price, state.iva);
}

/** "27 % de la venta", the one way the row, the sum and the dialogs say it. */
export function shareWords(state: PricingState): string | null {
  const margin = pricingGrossMargin(state);
  // Below cost, lossSentence() says it.
  return margin === null || lossSentence(state) !== null ? null : `${minus(formatPercentWhole(margin))} de la venta`;
}

/** "Pierdes 0,42 € por kilo.": the price is below what the product costs. */
export function lossSentence(state: PricingState, per: "kilo" | "unidad" = "kilo"): string | null {
  if (state.iva === null || state.price === null || state.price <= 0) return null;
  const loss = trueCost(state.cost, state.iva) - state.price;
  // Never "0,00": a loss under a cent reads as one.
  return loss > 1e-9 ? `Pierdes ${formatPriceNumber(Math.max(0.01, roundHalfUp(loss, 2)))} € por ${per}.` : null;
}

/** "Cambiar un precio" may save: the price is valid and so is the margin, where there is one to have. */
export function canSavePrice(state: PricingState): boolean {
  return state.price !== null && validatePricing(state).every((issue) => issue === "IVA_MISSING");
}

export function validatePricing(state: PricingState): PricingIssue[] {
  if (state.iva === null) return ["IVA_MISSING"];
  const issues: PricingIssue[] = [];
  if (state.source === "markup") {
    if (state.markup === null) issues.push("MARKUP_REQUIRED");
    else if (!isMarkupInRange(state.markup)) issues.push("MARKUP_OUT_OF_RANGE");
  }
  if (state.price === null) issues.push("PRICE_REQUIRED");
  else if (state.price <= 0) issues.push("PRICE_NOT_POSITIVE");
  else if (state.price > MAX_PRICE_PER_KG) issues.push("PRICE_TOO_HIGH");
  return issues;
}

export function clampMarkup(markup: number): number {
  return roundHalfUp(Math.min(MAX_MARKUP_PERCENT, Math.max(MIN_MARKUP_PERCENT, markup)), 2);
}

export type ResolvedPricing =
  | { ok: true; markup_percent: number; final_retail_price_per_kg: number }
  | { ok: false; issues: PricingIssue[] };

/**
 * Values to persist. The price is the source of truth; the markup sent is the one the
 * owner sees (typed or derived), clamped to numeric(5,2) / CHECK (> -100). With cost 0
 * the markup is undefined and stored as the maximum.
 */
export function resolvePricing(state: PricingState): ResolvedPricing {
  const issues = validatePricing(state);
  if (issues.length > 0 || state.price === null || state.iva === null) return { ok: false, issues };
  const markup = state.markup ?? markupFromPrice(state.cost, state.price, state.iva) ?? MAX_MARKUP_PERCENT;
  return { ok: true, markup_percent: clampMarkup(markup), final_retail_price_per_kg: state.price };
}

export type PublishItemResult = { ok: true; item: PublishItem } | { ok: false; issues: PricingIssue[] };

export function toPublishItem(invoiceLineId: string, state: PricingState, isPromo: boolean, priceWas: number | null = null, unit?: UnitTerms): PublishItemResult {
  // A case nobody has said comes first: without it there is no cost, and no price to judge.
  if (unit && unit.unitsPerCase === null) return { ok: false, issues: ["CASE_SIZE_MISSING"] };
  const resolved = resolvePricing(state);
  if (!resolved.ok) return resolved;
  const price = resolved.final_retail_price_per_kg;
  if (unit?.offer && toCents(unit.offer.price) > unit.offer.units * toCents(price)) return { ok: false, issues: ["OFFER_DEARER"] };
  const common = {
    invoice_line_id: invoiceLineId,
    markup_percent: resolved.markup_percent,
    is_promo: isPromo,
    // The rate on the screen; the product has it from then on.
    iva_percent: state.iva,
  };
  const parsed = unit
    ? PublishUnitItemSchema.safeParse({
        ...common,
        final_unit_price: price,
        units_per_case: unit.unitsPerCase,
        ...(unit.offer === undefined ? {} : { offer_units: unit.offer?.units ?? null, offer_price: unit.offer?.price ?? null }),
        ...(unit.min === undefined ? {} : { min_units: unit.min }),
      })
    : PublishItemSchema.safeParse({ ...common, final_retail_price_per_kg: price });
  // Ranges were checked above; a failure here can only be a malformed line id.
  if (!parsed.success) return { ok: false, issues: ["INVALID_LINE"] };
  return { ok: true, item: { ...parsed.data, price_was: priceWas } };
}
