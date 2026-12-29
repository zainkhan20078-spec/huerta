import { ALL_CATEGORY_BRACKETS, SHOP_IDS, type AnalyzeCratePhotoResponse, type CategoryBracket, type IvaRate } from "@/lib/contracts";
import { formatInt, roundHalfUp, type Offer } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { formatLongDayEs, madridToday } from "@/lib/time";
import { initPricing, keptPrice, pricingFromInputs, withCost, withIva, type PricingSource, type PricingState } from "./pricing";
import { draftRate } from "./rates";
import type { CratesByShop, DraftLineDto, UnloadingEventDto } from "./types";

/** Below this AI confidence the owner must confirm which invoice line the crates belong to. */
export const AUTO_MATCH_MIN_CONFIDENCE = 0.6;

/**
 * A published line with crates still on the van stays unloadable (crate scan) for this
 * many days after publishing; older leftovers are no longer offered.
 */
export const OPEN_PUBLISHED_WINDOW_DAYS = 7;

const collator = new Intl.Collator("es", { sensitivity: "base", numeric: true });

// ---------------------------------------------------------------------------
// Crates
// ---------------------------------------------------------------------------

export function emptyCratesByShop(): CratesByShop {
  return { 1: 0, 2: 0, 3: 0 };
}

export function remainingCrates(line: Pick<DraftLineDto, "crates_bought" | "crates_unloaded">): number {
  return Math.max(0, line.crates_bought - line.crates_unloaded);
}

export function sumCratesByShop(events: ReadonlyArray<Pick<UnloadingEventDto, "shop_id" | "confirmed_crates">>): CratesByShop {
  const out = emptyCratesByShop();
  for (const e of events) out[e.shop_id] += e.confirmed_crates;
  return out;
}

export function totalCrates(byShop: CratesByShop): number {
  return SHOP_IDS.reduce((acc, id) => acc + byShop[id], 0);
}

/** Grams that `crates` of this line represent (proportional, integer). */
export function gramsForCrates(line: Pick<DraftLineDto, "crates_bought" | "total_weight_grams">, crates: number): number {
  if (!(line.crates_bought > 0) || crates <= 0) return 0;
  return Math.round((line.total_weight_grams * crates) / line.crates_bought);
}

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

/** Which delivery a line came with: "Frutas Ebro SL, factura A-100, del 28 de diciembre" (the number when known). */
export function deliveryLabel(line: Pick<DraftLineDto, "supplier_name" | "invoice_source" | "invoice_number" | "invoice_date">): string {
  const supplier = line.supplier_name ?? (line.invoice_source === "manual" ? "Entrada manual" : "Proveedor desconocido");
  const day = formatLongDayEs(line.invoice_date);
  // Without the weekday: "28 de diciembre".
  return `${supplier}${line.invoice_number ? `, factura ${line.invoice_number}` : ""}, del ${day.slice(day.indexOf(" ") + 1)}`;
}

/** Where a line's crates are, only the shops that have some: "Tienda 1: 8, sin asignar: 12". */
export function crateSplit(line: Pick<DraftLineDto, "crates_by_shop" | "crates_bought" | "crates_unloaded">, shops: readonly Shop[]): string {
  const left = remainingCrates(line);
  const parts = shops.filter((s) => line.crates_by_shop[s.id] > 0).map((s) => `${s.name}: ${formatInt(line.crates_by_shop[s.id])}`);
  if (left > 0) parts.push(`${parts.length === 0 ? "Sin" : "sin"} asignar: ${formatInt(left)}`);
  return parts.join(", ");
}

/** Picture of a draft card: the proposed crate crop, else the product's current POS image. */
export function draftImageUrl(line: Pick<DraftLineDto, "proposed_image_url" | "product_image_url">): string | null {
  return line.proposed_image_url ?? line.product_image_url;
}

// ---------------------------------------------------------------------------
// Grouping (price review list)
// ---------------------------------------------------------------------------

export interface CategoryGroup<T> {
  category: CategoryBracket;
  items: T[];
}

export type Groupable = { category_bracket: CategoryBracket; product_name: string; created_at: string; invoice_line_id: string };

export function compareDrafts(a: Groupable, b: Groupable): number {
  return collator.compare(a.product_name, b.product_name) || a.created_at.localeCompare(b.created_at) || a.invoice_line_id.localeCompare(b.invoice_line_id);
}

/**
 * Groups in the fixed order Fruta, Verdura, Hortaliza, Frutos Secos, Otros, Envasados; empty groups
 * omitted; items sorted by product name. `lineOf` reads the line fields from each item.
 */
export function groupDraftsByCategory<T>(items: readonly T[], lineOf: (item: T) => Groupable): CategoryGroup<T>[] {
  return ALL_CATEGORY_BRACKETS.map((category) => ({
    category,
    items: items.filter((i) => lineOf(i).category_bracket === category).sort((a, b) => compareDrafts(lineOf(a), lineOf(b))),
  })).filter((g) => g.items.length > 0);
}

// ---------------------------------------------------------------------------
// Crate photo -> invoice line matching
// ---------------------------------------------------------------------------

export interface LineChoice {
  invoice_line_id: string;
  product_name: string;
  brand_name: string | null;
  supplier_name: string | null;
  remaining: number;
  /** AI similarity 0..1 (null for lines the AI did not consider). */
  score: number | null;
  /** Already published: its crates enter inventory as soon as they are unloaded. */
  published: boolean;
  invoice_date: string;
}

function toChoice(line: DraftLineDto, score: number | null): LineChoice {
  return {
    invoice_line_id: line.invoice_line_id,
    product_name: line.product_name,
    brand_name: line.brand_name,
    supplier_name: line.supplier_name,
    remaining: remainingCrates(line),
    score,
    published: line.status === "published",
    invoice_date: line.invoice_date,
  };
}

/** Lines (drafts and open published lines) that can still receive crates, alphabetically. */
export function assignableDrafts(drafts: readonly DraftLineDto[]): DraftLineDto[] {
  return drafts.filter((d) => remainingCrates(d) > 0).sort(compareDrafts);
}

/** Published on an earlier day: what is unloaded on it enters the stock at once, so he taps it himself. */
function ofAnotherDay(line: DraftLineDto, today: string): boolean {
  return line.status === "published" && madridToday(new Date(line.published_at ?? line.created_at)) < today;
}

/** The AI match is used directly only when confident, the line has crates left and it is not one of another day. */
export function autoMatchedLineId(analysis: AnalyzeCratePhotoResponse, drafts: readonly DraftLineDto[], today: string = madridToday()): string | null {
  const id = analysis.matched_invoice_line_id;
  if (id === null || analysis.confidence_score < AUTO_MATCH_MIN_CONFIDENCE) return null;
  const line = drafts.find((d) => d.invoice_line_id === id);
  return line && remainingCrates(line) > 0 && !ofAnotherDay(line, today) ? id : null;
}

/** "factura de hoy", "factura del 19 de diciembre" */
export function invoiceDayWords(invoiceDate: string, today: string = madridToday()): string {
  const long = formatLongDayEs(invoiceDate);
  return invoiceDate === today ? "factura de hoy" : `factura del ${long.slice(long.indexOf(" ") + 1)}`;
}

/** AI candidates (best first) resolved against the *current* drafts (fresher remaining counts). */
export function candidateChoices(analysis: AnalyzeCratePhotoResponse, drafts: readonly DraftLineDto[]): LineChoice[] {
  const seen = new Set<string>();
  const out: LineChoice[] = [];
  const push = (id: string | null, score: number | null) => {
    if (id === null || seen.has(id)) return;
    const line = drafts.find((d) => d.invoice_line_id === id);
    if (!line || remainingCrates(line) <= 0) return;
    seen.add(id);
    out.push(toChoice(line, score));
  };
  push(analysis.matched_invoice_line_id, analysis.confidence_score);
  for (const c of [...analysis.candidates].sort((a, b) => b.score - a.score)) push(c.invoice_line_id, c.score);
  return out;
}

/** "Otro producto": every assignable draft not already offered. */
export function otherChoices(drafts: readonly DraftLineDto[], excludeIds: ReadonlySet<string>): LineChoice[] {
  return assignableDrafts(drafts)
    .filter((d) => !excludeIds.has(d.invoice_line_id))
    .map((d) => toChoice(d, null));
}

/**
 * Why AssignShopModal asks the owner to pick the line (no line selected):
 * the AI was unsure; the owner cleared a usable match ("Cambiar producto"); or the
 * confidently matched line has no crates left.
 */
export function pickLineNotice(analysis: AnalyzeCratePhotoResponse, drafts: readonly DraftLineDto[]): string {
  if (analysis.matched_invoice_line_id === null || analysis.confidence_score < AUTO_MATCH_MIN_CONFIDENCE) {
    return "En la foto no queda claro qué producto es. Elígelo en la factura.";
  }
  const matched = drafts.find((d) => d.invoice_line_id === analysis.matched_invoice_line_id);
  if (matched && remainingCrates(matched) > 0) return "Elige el producto de la factura.";
  return "Esa línea ya no tiene cajas pendientes. Elige otra.";
}

export interface InitialCrateCount {
  value: number;
  /** The AI saw more crates than remain on the factura. */
  exceeded: boolean;
  /** The AI saw no crates at all. */
  noneDetected: boolean;
}

/** Pre-fill for the editable number: detected count clamped to [1, remaining]. */
export function initialCrateCount(detected: number, remaining: number): InitialCrateCount {
  const max = Math.max(1, remaining);
  const value = Math.min(max, Math.max(1, Math.trunc(detected)));
  return { value, exceeded: detected > remaining, noneDetected: detected <= 0 };
}

// ---------------------------------------------------------------------------
// Client edits merged with server data
// ---------------------------------------------------------------------------

/** What the client persists per invoice line (raw inputs, so typing is never lost). */
export interface DraftEdit {
  cost: number;
  markupInput: string;
  priceInput: string;
  source: PricingSource;
  isPromo: boolean;
  updatedAt: number;
  /** The rate he tapped. Left out = not asked or not answered; edits stored before it stay valid. */
  iva?: IvaRate;
  /** The price the shops had when it was saved (null = none). Left out in edits stored before. */
  shopPrice?: number | null;
  /** Only OFERTA or a rate was tapped: the price is still the proposed one. */
  untouched?: boolean;
  /** OFERTA was tapped. */
  offerSet?: boolean;
  /** Publishing skipped the line because the price had changed: the shops' price stands until he types one. */
  followShop?: boolean;
  /** Goods by unit: what he typed for the case, and the offer and minimum he set (null = none). */
  unitsPerCase?: number;
  offer?: Offer | null;
  min?: number | null;
}

/** What a line of goods by the case comes to, with what he has typed. */
export interface ResolvedUnit {
  unitsPerCase: number | null;
  /** The paper said no case size: its field stays on the row. */
  asked: boolean;
  /** As the row shows it; `offerSaid` = he set it here, and publishing sends it. */
  offer: Offer | null;
  offerSaid: boolean;
  min: number | null;
  minSaid: boolean;
}

export interface ResolvedDraft {
  line: DraftLineDto;
  pricing: PricingState;
  isPromo: boolean;
  edited: boolean;
  /** He has tapped a rate for this line: nothing more to ask about it. */
  rateAnswered: boolean;
  /** Present for goods sold by unit. */
  unit?: ResolvedUnit;
}

/**
 * Server row + optional local edit. An edit always wins over server values; if the
 * server cost or rate changed since the edit, the owner's driving field is kept.
 *
 * `keepPrice` (switch keep_price, DECISIONS 40 and 53): a product on sale starts at the price it has,
 * with its OFERTA mark, and the margin follows. A new product, and every one with the switch off,
 * starts at cost + 35 %. What was typed into "Añadir a mano" is his own price.
 */
export function resolveDraft(line: DraftLineDto, edit: DraftEdit | undefined, keepPrice: boolean): ResolvedDraft {
  const { unit } = line;
  if (!unit) return resolveLine(line, edit, keepPrice);
  const unitsPerCase = edit?.unitsPerCase ?? unit.units_per_case;
  // What the line cost over its units; unknown, and 0 here, until somebody has said the case.
  const cost = unitsPerCase && unit.line_amount !== null ? roundHalfUp(unit.line_amount / (line.crates_bought * unitsPerCase), 4) : (unit.cost_per_unit ?? 0);
  const resolved = resolveLine({ ...line, cost_per_kg: cost }, edit, keepPrice);
  const offerSaid = edit?.offer !== undefined;
  const offer = offerSaid ? (edit.offer ?? null) : unit.offer_said ? unit.offer : unit.product_offer;
  const minSaid = edit?.min !== undefined;
  return { ...resolved, unit: { unitsPerCase, asked: unit.units_per_case === null, offer, offerSaid, min: minSaid ? (edit.min ?? null) : unit.min_units, minSaid } };
}

function resolveLine(line: DraftLineDto, edit: DraftEdit | undefined, keepPrice: boolean): ResolvedDraft {
  const iva = edit?.iva ?? draftRate(line);
  const shop = shopPriceOf(line);
  if (edit?.followShop && shop !== null) {
    return { line, pricing: keptPrice(line.cost_per_kg, iva, shop), isPromo: edit.isPromo, edited: true, rateAnswered: edit.iva !== undefined };
  }
  if (edit) {
    // A price saved against another shop price is stale: publishing it would undo the newer one.
    const stale = edit.shopPrice !== undefined && edit.source === "price" && edit.shopPrice !== shopPriceOf(line);
    if (edit.untouched || stale) {
      const fresh = resolveLine(line, undefined, keepPrice);
      const pricing = withIva(fresh.pricing, iva);
      return { line, pricing, isPromo: edit.offerSet ? edit.isPromo : fresh.isPromo, edited: true, rateAnswered: edit.iva !== undefined };
    }
    const restored = pricingFromInputs(edit.cost, iva, edit.markupInput, edit.priceInput, edit.source);
    return { line, pricing: withCost(restored, line.cost_per_kg), isPromo: edit.isPromo, edited: true, rateAnswered: edit.iva !== undefined };
  }
  if (line.invoice_source === "manual") {
    return { line, pricing: initPricing(line.cost_per_kg, iva, { markup: line.markup_percent, price: line.final_retail_price_per_kg }), isPromo: line.is_promo, edited: false, rateAnswered: false };
  }
  if (keepPrice && line.product_is_active && line.product_current_price_per_kg > 0) {
    return { line, pricing: keptPrice(line.cost_per_kg, iva, line.product_current_price_per_kg), isPromo: line.product_is_promo, edited: false, rateAnswered: false };
  }
  // The price stored with a scanned line was worked out when it was read: the markup is what counts.
  return { line, pricing: initPricing(line.cost_per_kg, iva, { markup: line.markup_percent }), isPromo: line.is_promo, edited: false, rateAnswered: false };
}

/** The price the shops have for the line's product; null = none. */
export function shopPriceOf(line: Pick<DraftLineDto, "product_is_active" | "product_current_price_per_kg">): number | null {
  return line.product_is_active && line.product_current_price_per_kg > 0 ? line.product_current_price_per_kg : null;
}

export function toDraftEdit(
  pricing: PricingState,
  isPromo: boolean,
  updatedAt: number,
  iva?: IvaRate,
  saw: Pick<DraftEdit, "shopPrice" | "untouched" | "offerSet" | "unitsPerCase" | "offer" | "min"> = {},
): DraftEdit {
  return { cost: pricing.cost, markupInput: pricing.markupInput, priceInput: pricing.priceInput, source: pricing.source, isPromo, updatedAt, ...(iva === undefined ? {} : { iva }), ...saw };
}
