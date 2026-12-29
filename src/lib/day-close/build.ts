import { closesWeekly, closingDaysUnset, NOT_OPENED_NAME, WEEKLY_CLOSURE_NAME, type ShopClosingDays } from "@/lib/closing-days";
import { crateGramsOrNull } from "@/lib/crates";
import { addMarginBases, marginPercent, type MarginBase } from "@/lib/margin";
import { toCents } from "@/lib/money";
import type { Unit } from "@/lib/quantity";
import type { PaymentMethod } from "@/lib/contracts";
import type { CostedRow, NightlyDailyRow, NightlySalesRow, NightlySpoilageRow } from "@/lib/reports/nightly-data";
import { buildNightlyReport, shopMarginBase, type MarginFigures } from "@/lib/reports/nightly-report";
import type { PriceMismatchRow } from "@/lib/reports/price-mismatch";
import { salesKnown, shopDayState, type ProductDay, type ShopDay } from "@/lib/shop-day";
import { SCALE_SELLS_FROM_HOUR, stockKnownAtEnd, stockKnownAtStart, withGapDays, type ShopGaps } from "@/lib/stock-currency";
import { shopLabel, type Shop } from "@/lib/shops";
import { madridParts } from "@/lib/time";
import {
  HIGH_WASTE_MIN,
  HIGH_WASTE_PERCENT,
  SOLD_OUT_MAX,
  type Coverage,
  type DayCloseProduct,
  type DayCloseView,
  type Figures,
  type KiloSum,
  type MoneyGap,
  type ShopSummary,
  type Source,
  type SourceGap,
  type StockFix,
  type Verdict,
} from "./types";
import type { OtherPriceDifference } from "@/lib/closing/types";
import { reviewItems } from "./review";
import { hasActivity, maskFigures, sumFigures } from "./view";

/**
 * Turns the day_close(day) answer into the screen's view model. Pure.
 *
 * The header (revenue, tickets, margin, mismatches) is buildNightlyReport's, so it is the
 * 21:30 message's figures. The per-product equation uses the independent records for
 * deliveries, transfers and sales, and the ledger for stock and waste; each record is also
 * compared with its ledger rows.
 */

export interface LedgerStockRow {
  shop_id: number;
  product_id: string;
  opening_grams: number;
  received_grams: number;
  transfer_in_grams: number;
  transfer_out_grams: number;
  sold_grams: number;
  waste_grams: number;
  closing_grams: number;
  /** The same figures for a product sold by unit (its grams are 0); null or left out for a weighed one. */
  units?: { opening: number; received: number; transfer_in: number; transfer_out: number; sold: number; waste: number; count: number; closing: number } | null;
}

/** stock_currency(day): where the recorded stock is not current. */
export interface StockCurrency {
  shops: Array<{ shop_id: number; gap_before: string | null; gap_on_day: boolean; restarted?: boolean; restart_day?: string | null }>;
  since: Array<{ shop_id: number; product_id: string; day: string }>;
}

export interface DayCloseRaw {
  sales: NightlySalesRow[];
  daily: NightlyDailyRow[];
  costed: CostedRow[];
  spoilage: NightlySpoilageRow[];
  price_mismatches: PriceMismatchRow[];
  /** Lines of the shop's scale, and goods by unit at the till, charged away from the published price. */
  other_price_differences?: OtherPriceDifference[];
  price_differences: Array<{ shop_id: number; product_id: string; sold_price_per_kg: number; list_price_per_kg: number; difference: number }>;
  /** shop_day_sales(day, day): what is known of each shop's day, scale totals included. */
  days?: ShopDay[];
  /** product_day_sales(day): needed where a scale's products were typed in (no tickets). */
  products_sold?: ProductDay[];
  /** Shops where "Ventas de la balanza" is on. */
  typesTotals?: number[];
  payments: Array<{ shop_id: number; payment_method: PaymentMethod; tickets: number; total: number }>;
  /** Calendar holidays of the day that close the shops. */
  closures: string[];
  /** Each shop's weekly closing days. */
  closingDays: ShopClosingDays[];
  currency: StockCurrency;
  /** stock_currency(today), when the day shown is another one: what can be put right now. */
  current?: { day: string; currency: StockCurrency };
  /** Shops whose till is off now. */
  tillOff?: number[];
  /** Days a till was switched halfway (src/lib/till-days.ts). */
  partDays?: Array<{ shop_id: number; day: string }>;
  /** Shops marked "no abrió" on the day. */
  notOpened?: number[];
  late_sales: Array<{ shop_id: number; tickets: number; total: number; later_day_tickets: number }>;
  stock: LedgerStockRow[];
  other_movements: Array<{ shop_id: number; product_id: string; kind: string; grams: number }>;
  received_records: Array<{ shop_id: number; product_id: string; grams: number; units?: number | null }>;
  transfer_records: Array<{ shop_id: number; product_id: string; in_grams: number; out_grams: number; in_units?: number | null; out_units?: number | null }>;
  unpublished: Array<{ shop_id: number; product_id: string; crates: number }>;
  products: Array<{ id: string; name: string; category_bracket: string; default_crate_weight_grams: number }>;
}

export function isNegative(f: Figures): boolean {
  return f.closing < 0;
}

export function isHighWaste(f: Figures, unit: Unit): boolean {
  return f.waste >= HIGH_WASTE_MIN[unit] && f.waste * 100 > HIGH_WASTE_PERCENT * (f.opening + f.received + f.transferIn);
}

export function isSoldOut(f: Figures, unit: Unit): boolean {
  return f.closing >= 0 && f.closing <= SOLD_OUT_MAX[unit] && f.sold > 0;
}


const key = (shopId: number, productId: string) => `${shopId}:${productId}`;

function index<T extends { shop_id: number; product_id: string }>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.map((r) => [key(r.shop_id, r.product_id), r]));
}

/** The margin of a product in a shop: unknown when none of its lines has a cost. */
function marginCents(sale: NightlySalesRow | undefined): number | null {
  if (!sale) return 0;
  if (sale.lines_without_cost > 0 && toCents(sale.cost_known_revenue) === 0) return null;
  return toCents(sale.gross_margin_eur);
}

type Paid = Omit<ShopSummary, "moneyKnown" | "splitKnown" | "ticketsKnown" | "scaleCents">;

function summary(name: string, figures: MarginFigures | undefined, base: MarginBase, payments: DayCloseRaw["payments"]): Paid {
  const paid = (method: PaymentMethod) => payments.filter((p) => p.payment_method === method).reduce((acc, p) => acc + toCents(p.total), 0);
  const cash = paid("cash");
  const card = paid("card");
  const bizum = paid("bizum");
  return {
    name,
    revenueCents: toCents(figures?.revenue ?? 0),
    tickets: figures?.tickets ?? 0,
    marginCents: toCents(figures?.gross_margin_eur ?? 0),
    // Unrounded: the screen rounds it once (src/lib/margin.ts).
    marginPercent: marginPercent(base),
    linesWithoutCost: figures?.lines_without_cost ?? 0,
    cashCents: cash,
    cardCents: card,
    bizumCents: bizum,
    paidCents: cash + card + bizum,
    paidTickets: payments.reduce((acc, p) => acc + p.tickets, 0),
  };
}

export interface DayCloseOptions {
  /** The day is today, so what is in stock is still known for a shop that has not sold yet. */
  openDay?: boolean;
  /** False: "Aviso de precios distintos" is off, so off-list sales are not shown. */
  priceMismatches?: boolean;
  /** When the screen is read: before 06:00 a shop with its till off has not sold on its scale. */
  now?: Date;
}

/** Each shop's gaps for `day`: stock_currency's, plus the days its till was switched halfway. */
function gapsByShop(currency: StockCurrency, partDays: DayCloseRaw["partDays"] = [], day: string): Map<number, ShopGaps> {
  const ids = new Set([...currency.shops.map((s) => s.shop_id), ...partDays.map((p) => p.shop_id)]);
  return new Map(
    [...ids].map((id) => {
      const s = currency.shops.find((x) => x.shop_id === id);
      const gaps = s && { gapBefore: s.gap_before, gapOnDay: s.gap_on_day, restarted: s.restarted ?? false, restartDay: s.restart_day ?? null };
      return [id, withGapDays(gaps, partDays.filter((p) => p.shop_id === id).map((p) => p.day), day)];
    }),
  );
}

/** Whether a part day still hides stock: not once the stock was restarted that day. */
const hides = (partDay: boolean, gaps: ShopGaps | undefined, day: string) => partDay && !((gaps?.restartDay ?? "") >= day);

/** The shops whose stock is not known now, unless their till is off: nothing would put that right for long. */
function stockFixesOf(shops: ReadonlyArray<{ id: number }>, raw: DayCloseRaw, day: string, openDay: boolean): StockFix[] {
  const now = raw.current ?? { day, currency: raw.currency };
  const todayOpen = raw.current !== undefined || openDay;
  const gaps = gapsByShop(now.currency, raw.partDays, now.day);
  return shops.flatMap((shop, shopIndex) => {
    const g = gaps.get(shop.id);
    // Today never counts against a shop with its till on, unless it was switched on halfway.
    const halfway = hides(raw.partDays?.some((p) => p.shop_id === shop.id && p.day === now.day) ?? false, g, now.day);
    const fixDay = !g ? null : g.gapOnDay && (!todayOpen || halfway) ? now.day : g.gapBefore;
    if (fixDay === null || raw.tillOff?.includes(shop.id)) return [];
    if (!now.currency.since.some((r) => r.shop_id === shop.id && r.day <= fixDay)) return [];
    const recorded = now.currency.shops.find((s) => s.shop_id === shop.id);
    // stock_currency only lists days without a ticket; a day the till was switched halfway has them.
    // A shop that switched its till today has opened.
    const canMarkClosed = !(halfway && fixDay === now.day) && (recorded?.gap_before === fixDay || (recorded?.gap_on_day === true && fixDay === now.day));
    return [{ shopIndex, day: fixDay, canMarkClosed }];
  });
}

export function buildDayClose(day: string, configured: readonly Shop[], rows: DayCloseRaw, { openDay = false, priceMismatches = true, now = new Date() }: DayCloseOptions = {}): DayCloseView {
  const raw = priceMismatches ? rows : { ...rows, price_mismatches: [], price_differences: [], other_price_differences: [] };
  const records = new Map((raw.days ?? []).map((d) => [d.shop_id, d]));
  const booked = (shopId: number) => (records.get(shopId)?.booking_id ?? null) !== null;
  /** Goods sold by unit: their figures are units, and never stand beside grams. */
  const unitSales = (raw.products_sold ?? []).filter((p) => p.sold_by === "unit");
  /** What the tickets have of them. On a day with a scale's total as well, this is not all. */
  const unitTickets = unitSales.flatMap((p) => (p.till_revenue === null ? [] : [{ ...p, units_sold: p.till_units, revenue: p.till_revenue }]));
  const unitIds = new Set([...raw.stock.filter((r) => r.units).map((r) => r.product_id), ...unitSales.map((p) => p.product_id)]);
  const soldRow = (p: (typeof unitSales)[number], sold: number): NightlySalesRow => ({
    product_id: p.product_id,
    product_name: p.product_name,
    category_bracket: p.category_bracket,
    shop_id: p.shop_id,
    grams_sold: sold,
    revenue: p.revenue,
    cost_eur: p.cost_eur ?? 0,
    gross_margin_eur: p.gross_margin_eur ?? 0,
    lines_without_cost: p.lines_without_cost,
    cost_known_revenue: p.cost_known_revenue ?? 0,
  });
  const inputs = {
    date: day,
    shops: configured,
    // Their money is in the tickets as any other's, whatever a scale sold beside them.
    sales: [...raw.sales, ...unitTickets.map((p) => soldRow(p, 0))],
    inventory: raw.stock.map((r) => ({ shop_id: r.shop_id, product_id: r.product_id, remaining_grams: r.closing_grams, default_crate_weight_grams: null })),
    daily: raw.daily,
    costed: raw.costed,
    spoilage: raw.spoilage,
    priceMismatches: raw.price_mismatches,
  };
  const report = buildNightlyReport(inputs);

  // The configured shops, plus any other id the day's rows mention: nothing is left out.
  const ids = new Set(report.shops.map((s) => s.id));
  for (const r of [...raw.stock, ...raw.other_movements, ...raw.received_records, ...raw.transfer_records, ...raw.payments, ...raw.unpublished]) ids.add(r.shop_id);
  const shops = [...ids].sort((a, b) => a - b).map((id) => ({ id, name: report.shops.find((s) => s.id === id)?.name ?? shopLabel(id) }));
  const shopIndex = new Map(shops.map((s, i) => [s.id, i]));
  const indexOf = (shopId: number) => shopIndex.get(shopId) ?? 0;

  // A product sold by unit goes through the same sums, with its units where the grams stand.
  const stock = index(
    raw.stock.map((r) =>
      r.units
        ? { ...r, opening_grams: r.units.opening, received_grams: r.units.received, transfer_in_grams: r.units.transfer_in, transfer_out_grams: r.units.transfer_out, sold_grams: r.units.sold, waste_grams: r.units.waste, closing_grams: r.units.closing }
        : r,
    ),
  );
  const sales = index(raw.sales);
  // Of a day that stays a total only the tickets have sales by product.
  for (const p of unitTickets) sales.set(key(p.shop_id, p.product_id), soldRow(p, p.units_sold ?? 0));
  for (const p of unitSales) if (!booked(p.shop_id) || records.get(p.shop_id)?.state === "detail") sales.set(key(p.shop_id, p.product_id), soldRow(p, p.units_sold ?? 0));
  // A scale day with product rows has no tickets: without this its records would read as not adding up.
  for (const p of raw.products_sold ?? []) {
    if (p.sold_by === "unit" || !booked(p.shop_id) || records.get(p.shop_id)?.state !== "detail") continue;
    sales.set(key(p.shop_id, p.product_id), {
      product_id: p.product_id,
      product_name: p.product_name,
      category_bracket: p.category_bracket,
      shop_id: p.shop_id,
      grams_sold: p.grams_sold ?? 0,
      revenue: p.revenue,
      cost_eur: p.cost_eur ?? 0,
      gross_margin_eur: p.gross_margin_eur ?? 0,
      lines_without_cost: p.lines_without_cost,
      cost_known_revenue: p.cost_known_revenue ?? 0,
    });
  }
  const received = index(raw.received_records.map((r) => (unitIds.has(r.product_id) ? { ...r, grams: r.units ?? 0 } : r)));
  const transfers = index(raw.transfer_records.map((r) => (unitIds.has(r.product_id) ? { ...r, in_grams: r.in_units ?? 0, out_grams: r.out_units ?? 0 } : r)));
  const unpublished = index(raw.unpublished);
  const other = new Map<string, Record<string, number>>();
  for (const m of raw.other_movements) {
    const k = key(m.shop_id, m.product_id);
    other.set(k, { ...other.get(k), [m.kind]: (other.get(k)?.[m.kind] ?? 0) + m.grams });
  }
  for (const r of raw.stock) if (r.units && r.units.count !== 0) other.set(key(r.shop_id, r.product_id), { count: r.units.count });
  const info = new Map(raw.products.map((p) => [p.id, p]));
  const names = new Map(raw.sales.map((r) => [r.product_id, r]));
  const nameOf = (id: string) => info.get(id)?.name ?? names.get(id)?.product_name ?? id;

  const differenceKey = (d: { shop_id: number; product_id: string; sold_price_per_kg: number; list_price_per_kg: number }) =>
    `${d.shop_id}:${d.product_id}:${toCents(d.sold_price_per_kg)}:${toCents(d.list_price_per_kg)}`;
  const differences = new Map(raw.price_differences.map((d) => [differenceKey(d), toCents(d.difference)]));
  const offList = raw.price_mismatches.map((m) => ({
    shopIndex: indexOf(m.shop_id),
    productId: m.product_id,
    name: m.product_name,
    soldPriceCents: toCents(m.sold_price_per_kg),
    listPriceCents: toCents(m.list_price_per_kg),
    lines: m.lines,
    differenceCents: differences.get(differenceKey(m)) ?? 0,
  }));

  // The scale's lines only: goods by unit at the till have no price of before to be explained with.
  const scaleOffList = (raw.other_price_differences ?? [])
    .filter((d) => d.source === "scale")
    .map((d) => ({ ...d, shopIndex: indexOf(d.shop_id), name: nameOf(d.product_id) }));

  // A shop's state comes from its tickets and the calendar, never from a zero figure.
  const notOpened = new Set(raw.notOpened);
  const closures = shops.map((s) => raw.closures[0] ?? (closesWeekly(raw.closingDays, s.id, day) ? WEEKLY_CLOSURE_NAME : notOpened.has(s.id) ? NOT_OPENED_NAME : null));
  const tillOff = new Set(raw.tillOff);
  // With its till off a shop's scale sells without a record from 06:00.
  const scaleIdle = madridParts(now).hour < SCALE_SELLS_FROM_HOUR;
  const partDay = new Set((raw.partDays ?? []).filter((p) => p.day === day).map((p) => p.shop_id));
  const states = shops.map(
    (s, i) =>
      records.get(s.id)?.state ??
      shopDayState({
        tickets: report.shop_totals.find((t) => t.shop_id === s.id)?.tickets ?? 0,
        closed: closures[i] !== null,
        // No ticket is nothing sold only where the till was on all day.
        running: openDay && !tillOff.has(s.id) && !partDay.has(s.id),
      }),
  );
  const known = states.map(salesKnown);
  const gapsOf = gapsByShop(raw.currency, raw.partDays, day);
  // Where today's recorded stock still stands: nothing left the shop without a record so far.
  const running = shops.map((s) => openDay && (!tillOff.has(s.id) || scaleIdle) && !hides(partDay.has(s.id), gapsOf.get(s.id), day));
  const since = new Map(raw.currency.since.map((r) => [key(r.shop_id, r.product_id), r.day]));

  let rowsChecked = 0;
  let rowsWithDifference = 0;
  const differenceShops = new Set<number>();
  const productIds = new Set([...raw.stock, ...raw.other_movements, ...raw.sales, ...unitSales, ...raw.received_records, ...raw.transfer_records].map((r) => r.product_id));
  const all: DayCloseProduct[] = [...productIds].map((id) => {
    const unit: Unit = unitIds.has(id) ? "unit" : "g";
    const gaps: SourceGap[] = [];
    const perShop = shops.map((shop, i) => {
      const k = key(shop.id, id);
      const ledger = stock.get(k);
      const sale = sales.get(k);
      const transfer = transfers.get(k);
      const f: Figures = {
        opening: ledger?.opening_grams ?? 0,
        received: received.get(k)?.grams ?? 0,
        transferIn: transfer?.in_grams ?? 0,
        transferOut: transfer?.out_grams ?? 0,
        // A scale whose lines are kept on a day that stays a total: no sales by product, yet the stock fell by them.
        sold: states[i] === "total" ? (ledger?.sold_grams ?? 0) : (sale?.grams_sold ?? 0),
        waste: ledger?.waste_grams ?? 0,
        closing: ledger?.closing_grams ?? 0,
        other: other.get(k) ?? {},
        difference: 0,
        revenueCents: toCents(sale?.revenue ?? 0),
        marginCents: marginCents(sale),
        linesWithoutCost: sale?.lines_without_cost ?? 0,
      };
      const otherSum = Object.values(f.other).reduce((acc, n) => acc + n, 0);
      f.difference = f.closing - (f.opening + f.received + f.transferIn - f.transferOut - f.sold - f.waste + otherSum);

      const compared: Array<[Source, number, number]> = [
        ["sold", f.sold, ledger?.sold_grams ?? 0],
        ["received", f.received, ledger?.received_grams ?? 0],
        ["transferIn", f.transferIn, ledger?.transfer_in_grams ?? 0],
        ["transferOut", f.transferOut, ledger?.transfer_out_grams ?? 0],
      ];
      const before = gaps.length;
      for (const [source, records, inLedger] of compared) if (records !== inLedger) gaps.push({ shopIndex: i, source, records, ledger: inLedger });

      if (known[i] && (ledger || sale || transfer || received.has(k))) {
        rowsChecked += 1;
        if (gaps.length > before || f.difference !== 0) {
          rowsWithDifference += 1;
          differenceShops.add(i);
        }
      }
      return f;
    });
    const stockOf = shops.map((shop, i) => {
      const first = since.get(key(shop.id, id));
      const gaps = gapsOf.get(shop.id);
      return { opening: stockKnownAtStart(first, gaps), closing: stockKnownAtEnd(first, gaps, day, running[i]) };
    });
    const where = (test: (f: Figures, i: number) => boolean) => perShop.flatMap((f, i) => (test(f, i) ? [i] : []));
    const summed = (i: number) => known[i] && stockOf[i].opening && stockOf[i].closing;
    const coverage = (side: "opening" | "closing"): Coverage => {
      const holding = stockOf.filter((_, i) => hasActivity(perShop[i]));
      const count = holding.filter((s) => s[side]).length;
      return count === holding.length ? "all" : count === 0 ? "none" : "partial";
    };
    return {
      id,
      name: nameOf(id),
      category: unit === "unit" ? "Envasados" : (info.get(id)?.category_bracket ?? names.get(id)?.category_bracket ?? "Otros"),
      unit,
      shops: perShop,
      stock: stockOf,
      total: sumFigures(perShop.map((f, i) => maskFigures(f, { sales: known[i], ...stockOf[i] }))),
      coverage: { opening: coverage("opening"), closing: coverage("closing") },
      // day_close does not say a case size: goods by unit have no column in cases.
      crateSize: unit === "unit" ? null : crateGramsOrNull(info.get(id)?.default_crate_weight_grams ?? 0),
      sum: sumFigures(perShop.filter((_, i) => summed(i))),
      sumLeftOut: where((f, i) => !summed(i) && hasActivity(f)),
      unpublishedCrates: shops.map((s) => unpublished.get(key(s.id, id))?.crates ?? 0),
      gaps,
      negative: where((f, i) => stockOf[i].closing && isNegative(f)),
      highWaste: where((f, i) => stockOf[i].opening && isHighWaste(f, unit)),
      soldOut: where((f, i) => stockOf[i].closing && known[i] && isSoldOut(f, unit)),
      wasteUnjudged: where((f, i) => !stockOf[i].opening && f.waste > 0),
      offList: [...new Set([...offList.filter((o) => o.productId === id), ...scaleOffList.filter((o) => o.product_id === id)].map((o) => o.shopIndex))],
    };
  });
  all.sort((a, b) => b.total.revenueCents - a.total.revenueCents || a.name.localeCompare(b.name, "es"));
  const products = all.filter((p) => p.unit === "g");
  const unitProducts = all.filter((p) => p.unit === "unit");
  const unitDifferences = (priceMismatches ? (raw.other_price_differences ?? []) : [])
    .filter((d) => d.source === "till" && d.units !== null)
    .map((d) => ({ shopIndex: indexOf(d.shop_id), productId: d.product_id, name: nameOf(d.product_id), units: d.units!, amountCents: toCents(d.amount), listCents: toCents(d.list_amount) }));

  // The margin of a day is shop_day_sales()'s too: kilos and goods by unit, tickets and scale, as Resumen has it.
  const bases = shops.map((s): MarginBase => {
    const d = records.get(s.id);
    return d ? { margin: d.margin ?? 0, takingsCents: toCents(d.cost_known_revenue ?? 0) } : shopMarginBase(inputs, s.id);
  });
  const ticketSummaries = shops.map((s, i) => {
    const d = records.get(s.id);
    const tickets = summary(
      s.name,
      report.shop_totals.find((t) => t.shop_id === s.id),
      bases[i],
      raw.payments.filter((p) => p.shop_id === s.id),
    );
    // Of a day that stays a total there is no margin, so no line is missing in it.
    return d ? { ...tickets, marginCents: toCents(d.gross_margin_eur ?? 0), linesWithoutCost: d.state === "total" ? 0 : d.lines_without_cost } : tickets;
  });
  const moneyGaps: MoneyGap[] = ticketSummaries.flatMap((s, i) =>
    s.paidCents !== s.revenueCents || s.paidTickets !== s.tickets
      ? [{ shopIndex: i, revenueCents: s.revenueCents, paidCents: s.paidCents, tickets: s.tickets, paidTickets: s.paidTickets }]
      : [],
  );
  const verdicts = states.map((state, i): Verdict => {
    // A money gap is a contradiction between tickets and their lines, whatever the state.
    if (moneyGaps.some((m) => m.shopIndex === i) || differenceShops.has(i)) return "unbalanced";
    return salesKnown(state) ? "balanced" : "unchecked";
  });
  const verdict: Verdict = verdicts.includes("unbalanced") ? "unbalanced" : verdicts.includes("unchecked") ? "unchecked" : "balanced";

  // Where a shop has no row (never in a real read), only its tickets speak.
  const recordOf = (i: number): ShopDay =>
    records.get(shops[i].id) ?? {
      shop_id: shops[i].id, day, state: states[i], opening: "unset", today: openDay, first_record: day, part_day: partDay.has(shops[i].id),
      sells_on: tillOff.has(shops[i].id) ? "scale" : "till",
      revenue: states[i] === "missing" ? null : ticketSummaries[i].revenueCents / 100,
      tickets: states[i] === "missing" ? null : ticketSummaries[i].tickets,
      booking_id: null, covers_from: null, covers_to: null, scale_unused: false, lines: 0,
      gross_margin_eur: null, margin: null, cost_known_revenue: null, lines_without_cost: 0,
    };
  // The money of a day is shop_day_sales()'s: the tickets, and what a scale gave on top of them.
  const shopSummaries = ticketSummaries.map((s, i): ShopSummary => {
    const d = recordOf(i);
    const moneyKnown = d.state === "closed" || d.revenue !== null;
    const scaleCents = d.booking_id !== null && d.revenue !== null ? toCents(d.revenue) - s.paidCents : 0;
    return {
      ...s,
      revenueCents: s.revenueCents + scaleCents,
      moneyKnown,
      splitKnown: moneyKnown && (s.paidTickets > 0 || d.booking_id === null),
      ticketsKnown: (salesKnown(d.state) && d.booking_id === null) || d.tickets !== null,
      scaleCents,
    };
  });
  const combined = summary("Total", report.combined, addMarginBases(bases), raw.payments);
  const counted = shopSummaries.filter((s) => s.moneyKnown);
  const total: ShopSummary = {
    ...combined,
    revenueCents: counted.reduce((acc, s) => acc + s.revenueCents, 0),
    marginCents: records.size > 0 ? shopSummaries.reduce((acc, s) => acc + s.marginCents, 0) : combined.marginCents,
    linesWithoutCost: shopSummaries.reduce((acc, s) => acc + s.linesWithoutCost, 0),
    // Only of the shops of which all of them are known: beside a scale's total, a shop's tickets are not its day.
    tickets: shopSummaries.reduce((acc, s) => acc + (s.ticketsKnown ? s.tickets : 0), 0),
    moneyKnown: counted.length > 0,
    splitKnown: shopSummaries.some((s) => s.splitKnown),
    ticketsKnown: shopSummaries.some((s) => s.ticketsKnown),
    scaleCents: counted.reduce((acc, s) => acc + s.scaleCents, 0),
  };

  const view = {
    day,
    openDay,
    shops: shops.map((s, i) => ({
      ...s,
      state: states[i],
      closure: states[i] === "closed" ? closures[i] : null,
      verdict: verdicts[i],
      salesKnown: known[i],
      tillOff: tillOff.has(s.id),
      restarted: gapsOf.get(s.id)?.restarted ?? false,
      partDay: partDay.has(s.id),
      record: recordOf(i),
      typesTotals: raw.typesTotals?.includes(s.id) ?? false,
    })),
    summary: { shops: shopSummaries, total },
    products,
    otherKinds: [...new Set(raw.other_movements.map((m) => m.kind))].sort(),
    offList,
    scaleOffList,
    unpublished: raw.unpublished.map((u) => ({ shopIndex: indexOf(u.shop_id), productId: u.product_id, name: nameOf(u.product_id), crates: u.crates })),
    lateSales: {
      tickets: raw.late_sales.reduce((acc, l) => acc + l.tickets, 0),
      totalCents: raw.late_sales.reduce((acc, l) => acc + toCents(l.total), 0),
      laterDayTickets: raw.late_sales.reduce((acc, l) => acc + l.later_day_tickets, 0),
      shopIndexes: raw.late_sales.filter((l) => l.tickets > 0).map((l) => indexOf(l.shop_id)),
    },
    checks: { verdict, rowsChecked, rowsWithDifference, moneyGaps },
    closingDaysUnset: closingDaysUnset(raw.closingDays),
    stockFixes: stockFixesOf(shops, raw, day, openDay),
    kilos: kiloSums(products, known),
    // Left out on a day without goods by unit: the screen is then exactly as it was.
    ...(unitProducts.length > 0 && { unitProducts, units: kiloSums(unitProducts, known) }),
    ...(unitDifferences.length > 0 && { unitDifferences }),
  };
  return { ...view, review: reviewItems({ ...view, products: all }) };
}

/** Each shop's day in kilos, and the shops whose sum is complete added up. */
function kiloSums(products: readonly DayCloseProduct[], known: readonly boolean[]): DayCloseView["kilos"] {
  const shops = known.map((sales, i): KiloSum => {
    const held = products.filter((p) => hasActivity(p.shops[i]));
    const f = sumFigures(held.map((p) => p.shops[i]));
    const every = (side: "opening" | "closing") => held.every((p) => p.stock[i][side]);
    return {
      opening: every("opening") ? f.opening : null,
      received: f.received,
      transferIn: f.transferIn,
      transferOut: f.transferOut,
      sold: sales ? f.sold : null,
      waste: f.waste,
      other: f.other,
      closing: every("closing") ? f.closing : null,
      difference: sales ? f.difference : 0,
      unknownStock: held.filter((p) => !(p.stock[i].opening && p.stock[i].closing)).length,
    };
  });
  const complete = (s: KiloSum) => s.opening !== null && s.sold !== null && s.closing !== null;
  const counted = shops.filter(complete);
  const add = (pick: (s: KiloSum) => number) => counted.reduce((acc, s) => acc + pick(s), 0);
  const other: Record<string, number> = {};
  for (const s of counted) for (const [kind, grams] of Object.entries(s.other)) other[kind] = (other[kind] ?? 0) + grams;
  const total: KiloSum = {
    opening: add((s) => s.opening ?? 0),
    received: add((s) => s.received),
    transferIn: add((s) => s.transferIn),
    transferOut: add((s) => s.transferOut),
    sold: add((s) => s.sold ?? 0),
    waste: add((s) => s.waste),
    other,
    closing: add((s) => s.closing ?? 0),
    difference: add((s) => s.difference),
    unknownStock: shops.reduce((acc, s) => acc + s.unknownStock, 0),
  };
  return { shops, total: counted.length === 0 ? null : total, leftOut: shops.flatMap((s, i) => (complete(s) ? [] : [i])) };
}
