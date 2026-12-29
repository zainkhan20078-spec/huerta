import { SHOP_IDS, type ShopId } from "@/lib/contracts";
import { formatCount, formatInt, formatPercent, formatPriceNumber, offerSaves, toCents } from "@/lib/money";
import { bigPriceChanges, type PriceChange } from "@/lib/closing/price-words";
import { gramsForCrates, remainingCrates, shopPriceOf, type ResolvedDraft } from "./drafts";
import { isLowMarkup, toPublishItem, type PricingIssue, type PublishItem } from "./pricing";
import { rateQuestion } from "./rates";

/**
 * Preview of "Publicar en las 3 tiendas" (publish_invoice_lines): what enters
 * each shop's inventory, how many POS prices change, and what blocks / deserves a warning.
 */

export interface ShopIntake {
  crates: number;
  /** Units of goods sold by unit entering the shop; never added to grams. */
  units?: number;
  /** Estimated grams entering the shop (crates × line weight per crate, proportional). */
  grams: number;
  lines: number;
}

export interface LineRef {
  invoice_line_id: string;
  product_name: string;
}

export interface PublishSummary {
  /** Valid items, in draft order (only sent when `canPublish`). */
  items: PublishItem[];
  totalLines: number;
  perShop: Record<ShopId, ShopIntake>;
  /** Distinct products whose POS €/kg changes (already active products only). */
  priceChanges: number;
  /** Those whose price moves so much that it is said out loud. */
  bigChanges: PriceChange[];
  /** Products that become visible on the POS for the first time. */
  newProducts: number;
  /** Distinct products that will show the OFERTA badge. */
  promoCount: number;
  /** Crates still on the van: they will not enter any inventory now. */
  unassigned: Array<LineRef & { crates: number }>;
  lowMarkup: Array<LineRef & { markup: number }>;
  needsReview: LineRef[];
  /** Rates the paper put in doubt that he has not tapped: the selected one counts. */
  rateDoubts: Array<LineRef & { words: string }>;
  /** Lines with an invalid price (e.g. 0) or no rate: publishing is blocked until fixed. */
  blocked: Array<LineRef & { issues: PricingIssue[] }>;
  canPublish: boolean;
  /** Offers that end because they save nothing at the new price, each said in a sentence. */
  endedOffers: string[];
}

function ref(d: ResolvedDraft): LineRef {
  return { invoice_line_id: d.line.invoice_line_id, product_name: d.line.product_name };
}

/**
 * publish_invoice_lines order: created_at desc, then id desc. Timestamps are compared as
 * the PostgREST strings (same zone, microsecond precision, which Date would truncate).
 */
function isNewerLine(a: ResolvedDraft["line"], b: ResolvedDraft["line"]): boolean {
  if (a.created_at !== b.created_at) return a.created_at > b.created_at;
  return a.invoice_line_id > b.invoice_line_id;
}

/**
 * When a product appears in several drafts, the newest line (created_at, then id) sets
 * the POS price and OFERTA (publish_invoice_lines rule). The photo is not previewed here.
 */
export function winningDraftsByProduct(drafts: readonly ResolvedDraft[]): Map<string, ResolvedDraft> {
  const winners = new Map<string, ResolvedDraft>();
  for (const d of drafts) {
    const current = winners.get(d.line.product_id);
    if (!current || isNewerLine(d.line, current.line)) winners.set(d.line.product_id, d);
  }
  return winners;
}

export function computePublishSummary(drafts: readonly ResolvedDraft[]): PublishSummary {
  const emptyIntake = (): ShopIntake => ({ crates: 0, grams: 0, lines: 0 });
  const perShop: Record<ShopId, ShopIntake> = { 1: emptyIntake(), 2: emptyIntake(), 3: emptyIntake() };
  const items: PublishItem[] = [];
  const blocked: PublishSummary["blocked"] = [];
  const unassigned: PublishSummary["unassigned"] = [];
  const lowMarkup: PublishSummary["lowMarkup"] = [];
  const needsReview: LineRef[] = [];
  const rateDoubts: PublishSummary["rateDoubts"] = [];

  for (const d of drafts) {
    const iva = d.pricing.iva;
    if (!d.rateAnswered && iva !== null && rateQuestion(d.line) !== null) {
      const paper = d.line.iva_printed;
      const note = paper === null || paper === iva ? `antes ${formatPercent(d.line.product_iva ?? iva)}` : `la factura dice ${formatPercent(paper)}`;
      rateDoubts.push({ ...ref(d), words: `${d.line.product_name}, ${formatPercent(iva)} (${note})` });
    }
    const unit = d.unit && { unitsPerCase: d.unit.unitsPerCase, ...(d.unit.offerSaid ? { offer: d.unit.offer } : {}), ...(d.unit.minSaid ? { min: d.unit.min } : {}) };
    const result = toPublishItem(d.line.invoice_line_id, d.pricing, d.isPromo, shopPriceOf(d.line), unit);
    if (result.ok) items.push(result.item);
    else blocked.push({ ...ref(d), issues: result.issues });

    for (const shopId of SHOP_IDS) {
      const crates = d.line.crates_by_shop[shopId];
      if (crates <= 0) continue;
      perShop[shopId].crates += crates;
      perShop[shopId].grams += gramsForCrates(d.line, crates);
      if (d.unit?.unitsPerCase) perShop[shopId].units = (perShop[shopId].units ?? 0) + crates * d.unit.unitsPerCase;
      perShop[shopId].lines += 1;
    }

    const left = remainingCrates(d.line);
    if (left > 0) unassigned.push({ ...ref(d), crates: left });
    if (isLowMarkup(d.pricing) && d.pricing.markup !== null) lowMarkup.push({ ...ref(d), markup: d.pricing.markup });
    if (d.line.needs_review) needsReview.push(ref(d));
  }

  const changed: PriceChange[] = [];
  const endedOffers: string[] = [];
  let priceChanges = 0;
  let newProducts = 0;
  let promoCount = 0;
  for (const d of winningDraftsByProduct(drafts).values()) {
    if (d.isPromo) promoCount += 1;
    const offer = d.unit?.offer;
    const price = d.pricing.price;
    if (d.unit && offer && price !== null && price > 0 && !offerSaves(price, offer)) {
      endedOffers.push(`Se quita la oferta de ${d.line.product_name}: con ${formatPriceNumber(price)} €/ud, ${formatInt(offer.units)} sueltas cuestan ${formatPriceNumber((offer.units * toCents(price)) / 100)} €.`);
    }
    if (!d.line.product_is_active) newProducts += 1;
    else if (d.pricing.price !== null && toCents(d.pricing.price) !== toCents(d.line.product_current_price_per_kg)) {
      priceChanges += 1;
      changed.push({ name: d.line.product_name, from: d.line.product_current_price_per_kg, to: d.pricing.price });
    }
  }

  return {
    items,
    totalLines: drafts.length,
    perShop,
    priceChanges,
    bigChanges: bigPriceChanges(changed),
    newProducts,
    promoCount,
    unassigned,
    lowMarkup,
    needsReview,
    rateDoubts,
    blocked,
    canPublish: blocked.length === 0 && items.length > 0,
    endedOffers,
  };
}

/** What changes for the customer: "Cambian 8 precios. Hay 1 producto nuevo y 2 en oferta." */
export function publishSentence({ priceChanges, newProducts, promoCount }: Pick<PublishSummary, "priceChanges" | "newProducts" | "promoCount">, offers: boolean): string {
  const changes = priceChanges === 0 ? "No cambia ningún precio." : `${priceChanges === 1 ? "Cambia" : "Cambian"} ${formatCount(priceChanges, { one: "precio", other: "precios" })}.`;
  const extra = [
    ...(newProducts === 0 ? [] : [formatCount(newProducts, { one: "producto nuevo", other: "productos nuevos" })]),
    ...(!offers || promoCount === 0 ? [] : [newProducts === 0 ? `${formatCount(promoCount, { one: "producto", other: "productos" })} en oferta` : `${formatInt(promoCount)} en oferta`]),
  ];
  return extra.length === 0 ? changes : `${changes} Hay ${extra.join(" y ")}.`;
}

/** What the bar says while publishing is blocked. */
export function blockedSentence(blocked: PublishSummary["blocked"]): string {
  if (blocked.every((b) => b.issues.includes("CASE_SIZE_MISSING"))) {
    return blocked.length === 1 ? `${blocked[0].product_name}: falta cuántas unidades trae la caja.` : `Faltan datos en ${formatCount(blocked.length, { one: "producto", other: "productos" })}.`;
  }
  if (blocked.every((b) => b.issues.includes("IVA_MISSING"))) {
    return blocked.length === 1 ? `${blocked[0].product_name}: falta el IVA.` : `Faltan datos en ${formatCount(blocked.length, { one: "producto", other: "productos" })}.`;
  }
  return `${formatCount(blocked.length, { one: "producto tiene", other: "productos tienen" })} un precio no válido.`;
}

/** A line the server did not publish (already published elsewhere, or gone) and the short reason. */
export interface SkippedLine {
  product_name: string;
  message: string;
}

/** The toast after "Publicar": "5 productos publicados en las 3 tiendas", plus what was skipped and why. `scaleList`: somebody still has to key them in. */
export function publishedMessage(published: number, skipped: readonly SkippedLine[], scaleList = false): string {
  const done = `${formatCount(published, { one: "producto publicado", other: "productos publicados" })}${scaleList ? "" : " en las 3 tiendas"}`;
  if (skipped.length === 0) return done;
  return `${done}. Omitidos: ${skipped.map((s) => `${s.product_name} (${s.message})`).join(", ")}`;
}
