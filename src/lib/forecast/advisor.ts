import { DEFAULT_CRATE_GRAMS, isCrateWeight } from "@/lib/crates";
import { gramsToCrates, roundHalfUp, toCents } from "@/lib/money";
import { addDays, daysBetween, weekdayOf } from "@/lib/time";
import type { ClosureDay, ForecastReason } from "./messages";

/**
 * Morning smart buying advisor (spec §S5.3). Pure: the rows are what is known of the shops that
 * open on D (adviceFor, ./advice.ts), and the events those of [D, D+4] in v_calendar_events
 * (product patterns already resolved into affected_product_ids by the view).
 *
 *   avg      = grams_sold_7d / max(1, open_days_7d)
 *   expected = avg × day_of_week_factor × fiesta_multiplier
 *   recommended_grams  = max(0, ceil(expected × 1.10 − current_stock_grams)) + usual part
 *   recommended_crates = ceil(recommended_grams / default_crate_weight_grams)
 *
 * The usual part stands in for the shops whose sales per product nobody knows: their part of the
 * usual order as it is, with no factor on top and no stock taken off.
 *
 * All factors are carried as exact integers (percent / hundredths) and the chain is
 * evaluated with BigInt, so a ceil() never rounds up a float artefact
 * (10000 × 1.1 = 11000.000000000002 in binary floating point).
 * formatForecastMessage (./format.ts) turns the result into the owner message.
 */

export const SAFETY_BUFFER_PERCENT = 110;
export const FIESTA_WINDOW_DAYS = 4;
export const MIN_ALERT_DELTA_CRATES = 2;
export const ALERT_DELTA_PERCENT = 15;

/** A product and its usual orders of the weekday: the owner's, and what was bought on the last four. */
export interface ForecastProductRow {
  product_id: string;
  product_name: string;
  category_bracket: string;
  default_crate_weight_grams: number;
  configured_baseline_crates: number | null;
  historical_baseline_crates: number | null;
}

export interface ForecastInputRow extends ForecastProductRow {
  grams_sold_7d: number;
  open_days_7d: number;
  current_stock_grams: number;
  /** What left the shelf of each shop worked out by its counts: grams in so many opening days (./use.ts). */
  used?: ReadonlyArray<{ grams: number; days: number }>;
  /** How much of the usual order the shops without sales per product stand for: `part` of `of`. Absent when every shop's sales are known. */
  usual_part?: { part: number; of: number };
}

export interface CalendarEventRow {
  event_date: string;
  event_name: string;
  demand_multiplier: number;
  affected_categories: readonly string[];
  affected_product_ids: readonly string[];
  shops_closed: boolean;
}

export type AlertReason = "baseline_delta" | "fiesta" | "no_baseline";
export type AlertLevel = "none" | "info" | "action";

export interface FiestaInfo {
  event_name: string;
  event_date: string;
  days_until: number;
  shops_closed: boolean;
}

export interface ProductForecast {
  product_id: string;
  product_name: string;
  category_bracket: string;
  crate_weight_grams: number;
  grams_sold_7d: number;
  open_days_7d: number;
  /** Rounded to whole grams for display; the recommendation uses the exact ratio. */
  avg_daily_grams_7d: number;
  current_stock_grams: number;
  current_stock_crates: number;
  day_of_week_factor: number;
  fiesta_multiplier: number;
  fiesta: FiestaInfo | null;
  /** avg × dow × fiesta, rounded to whole grams for display. */
  expected_demand_grams: number;
  safety_buffer: number;
  /** Grams a day that left the shops worked out by counts, rounded for display; 0 with none. */
  counted_daily_grams: number;
  /** Of recommended_grams, what comes from the usual order for shops without sales per product. */
  usual_part_grams: number;
  recommended_grams: number;
  recommended_crates: number;
  baseline_crates: number | null;
  baseline_source: "configured" | "historical" | null;
  delta_crates: number | null;
  alert_threshold_crates: number | null;
  alert: boolean;
  alert_level: AlertLevel;
  alert_reasons: AlertReason[];
  reasons: ForecastReason[];
}

export interface ForecastResult {
  date: string;
  weekday: number;
  day_of_week_factor: number;
  closed: { event_name: string } | null;
  /** Days in (date, date+4] on which the shops are closed, so the owner buys ahead. */
  closures: ClosureDay[];
  /** Every evaluated product (skipped ones excluded), by name. */
  products: ProductForecast[];
  /** Products with alert_level != none, by |delta| desc. */
  alerts: ProductForecast[];
  skipped: number;
}

// ---------------------------------------------------------------------------
// Building blocks (exported for tests)
// ---------------------------------------------------------------------------

/** +30% Fri/Sat, −15% Mon/Tue, otherwise 1.00 — as an integer percent. */
export function dayOfWeekFactorPercent(weekday: number): number {
  if (weekday === 5 || weekday === 6) return 130;
  if (weekday === 1 || weekday === 2) return 85;
  return 100;
}

/** ARCHITECTURE.md §3.2: product id listed, OR category listed, OR both lists empty (applies to all). */
export function eventAppliesTo(event: CalendarEventRow, product: Pick<ForecastInputRow, "product_id" | "category_bracket">): boolean {
  if (event.affected_product_ids.length === 0 && event.affected_categories.length === 0) return true;
  const id = product.product_id.toLowerCase();
  return event.affected_product_ids.some((p) => p.toLowerCase() === id) || event.affected_categories.includes(product.category_bracket);
}

/**
 * The applicable event with the highest multiplier in [date, date+4] (ties: nearest, then name).
 * A lone demand-reducing event (multiplier < 1.00) is applied too; when the winner is exactly
 * 1.00 (e.g. a plain closure) the result is neutral: { hundredths: 100, event: null }.
 */
export function pickFiesta(
  date: string,
  events: readonly CalendarEventRow[],
  product: Pick<ForecastInputRow, "product_id" | "category_bracket">,
): { hundredths: number; event: FiestaInfo | null } {
  const last = addDays(date, FIESTA_WINDOW_DAYS);
  let best: { hundredths: number; event: FiestaInfo } | null = null;
  for (const e of events) {
    if (e.event_date < date || e.event_date > last || !eventAppliesTo(e, product)) continue;
    const hundredths = toCents(e.demand_multiplier); // ×100, half-up (numeric(4,2) is exact)
    const info: FiestaInfo = { event_name: e.event_name, event_date: e.event_date, days_until: daysBetween(date, e.event_date), shops_closed: e.shops_closed };
    if (
      !best ||
      hundredths > best.hundredths ||
      (hundredths === best.hundredths &&
        (info.days_until < best.event.days_until || (info.days_until === best.event.days_until && info.event_name < best.event.event_name)))
    ) {
      best = { hundredths, event: info };
    }
  }
  return best && best.hundredths !== 100 ? best : { hundredths: 100, event: null };
}

/** One entry per day in (date, date+4] with a shops_closed event (any multiplier, 1.00 included), by date. */
export function upcomingClosures(date: string, events: readonly CalendarEventRow[]): ClosureDay[] {
  const last = addDays(date, FIESTA_WINDOW_DAYS);
  const namesByDay = new Map<string, string[]>();
  for (const e of events) {
    if (!e.shops_closed || e.event_date <= date || e.event_date > last) continue;
    namesByDay.set(e.event_date, [...(namesByDay.get(e.event_date) ?? []), e.event_name]);
  }
  return [...namesByDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, names]) => ({ daysUntil: daysBetween(date, day), weekday: weekdayOf(day), eventNames: names }));
}

function ceilDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b === BigInt(0) || a < BigInt(0) ? q : q + BigInt(1);
}

function roundDiv(a: bigint, b: bigint): bigint {
  // Half-up for non-negative a.
  return (a * BigInt(2) + b) / (b * BigInt(2));
}

export function resolveBaseline(row: Pick<ForecastInputRow, "configured_baseline_crates" | "historical_baseline_crates">): {
  crates: number | null;
  source: "configured" | "historical" | null;
} {
  if (row.configured_baseline_crates !== null) return { crates: row.configured_baseline_crates, source: "configured" };
  if (row.historical_baseline_crates !== null) return { crates: roundHalfUp(row.historical_baseline_crates, 0), source: "historical" };
  return { crates: null, source: null };
}

/** |recommended − baseline| >= max(2, ceil(15% × baseline)). */
export function alertThreshold(baseline: number): number {
  return Math.max(MIN_ALERT_DELTA_CRATES, Number(ceilDiv(BigInt(ALERT_DELTA_PERCENT * baseline), BigInt(100))));
}

export function forecastProduct(date: string, row: ForecastInputRow, events: readonly CalendarEventRow[]): ProductForecast {
  const weekday = weekdayOf(date);
  const dowPct = dayOfWeekFactorPercent(weekday);
  const openDays = Math.max(1, row.open_days_7d);
  // A stored weight no crate can have would ask for hundreds of crates: the usual 10 kg instead.
  const crateKnown = isCrateWeight(row.default_crate_weight_grams);
  const crateWeight = crateKnown ? row.default_crate_weight_grams : DEFAULT_CRATE_GRAMS;
  const sold = Math.max(0, row.grams_sold_7d);
  const stock = Math.max(0, row.current_stock_grams);
  const used = row.used ?? [];
  // Nothing is worked out: neither the weekday nor a fiesta says anything of a usual order.
  const onlyUsual = sold === 0 && used.length === 0 && row.usual_part !== undefined;
  const fiesta = onlyUsual ? { hundredths: 100, event: null } : pickFiesta(date, events, row);

  // What leaves a day: the sales over their days, plus each shop's counts over theirs, as one exact fraction.
  let [daily, days] = [BigInt(sold), BigInt(openDays)];
  let [byCounts, countDays] = [BigInt(0), BigInt(1)];
  for (const u of used) {
    [byCounts, countDays] = [byCounts * BigInt(u.days) + BigInt(u.grams) * countDays, countDays * BigInt(u.days)];
  }
  [daily, days] = [daily * countDays + byCounts * days, days * countDays];
  // grams × percent × hundredths × percent over (days × 10^6)
  const num = daily * BigInt(dowPct) * BigInt(fiesta.hundredths) * BigInt(SAFETY_BUFFER_PERCENT);
  const den = days * BigInt(1_000_000);
  const baseline = resolveBaseline(row);
  const usualPart =
    row.usual_part === undefined || baseline.crates === null || row.usual_part.of <= 0
      ? 0
      : Number(roundDiv(BigInt(baseline.crates) * BigInt(crateWeight) * BigInt(row.usual_part.part), BigInt(row.usual_part.of)));
  const recommendedGrams = Math.max(0, Number(ceilDiv(num - BigInt(stock) * den, den))) + usualPart;
  const recommendedCrates = Number(ceilDiv(BigInt(recommendedGrams), BigInt(crateWeight)));

  const delta = baseline.crates === null ? null : recommendedCrates - baseline.crates;
  const threshold = baseline.crates === null ? null : alertThreshold(baseline.crates);

  const alertReasons: AlertReason[] = [];
  if (delta !== null && threshold !== null && Math.abs(delta) >= threshold) alertReasons.push("baseline_delta");
  if (fiesta.event) alertReasons.push("fiesta");
  if (baseline.crates === null && recommendedCrates > 0) alertReasons.push("no_baseline");
  const alertLevel: AlertLevel =
    alertReasons.includes("baseline_delta") || alertReasons.includes("fiesta") ? "action" : alertReasons.length > 0 ? "info" : "none";

  const reasons: ForecastReason[] = [];
  if (!crateKnown) reasons.push({ kind: "bad_crate", grams: row.default_crate_weight_grams });
  const stockCratesWhole = roundHalfUp(stock / crateWeight, 0);
  if (stockCratesWhole >= 1) reasons.push({ kind: "stock", crates: stockCratesWhole });
  if (sold === 0 && used.length === 0 && !onlyUsual) reasons.push({ kind: "no_sales" });
  if (dowPct !== 100 && !onlyUsual) reasons.push({ kind: "weekday", weekday, trend: dowPct < 100 ? "slow" : "busy" });
  if (fiesta.event) {
    reasons.push({
      kind: "fiesta",
      eventName: fiesta.event.event_name,
      daysUntil: fiesta.event.days_until,
      shopsClosed: fiesta.event.shops_closed,
      trend: fiesta.hundredths < 100 ? "slow" : "busy",
    });
  }

  return {
    product_id: row.product_id,
    product_name: row.product_name,
    category_bracket: row.category_bracket,
    crate_weight_grams: crateWeight,
    grams_sold_7d: sold,
    open_days_7d: openDays,
    avg_daily_grams_7d: Number(roundDiv(BigInt(sold), BigInt(openDays))),
    current_stock_grams: stock,
    current_stock_crates: gramsToCrates(stock, crateWeight),
    day_of_week_factor: dowPct / 100,
    fiesta_multiplier: fiesta.hundredths / 100,
    fiesta: fiesta.event,
    expected_demand_grams: Number(roundDiv(daily * BigInt(dowPct) * BigInt(fiesta.hundredths), days * BigInt(10_000))),
    counted_daily_grams: Number(roundDiv(byCounts, countDays)),
    safety_buffer: SAFETY_BUFFER_PERCENT / 100,
    usual_part_grams: usualPart,
    recommended_grams: recommendedGrams,
    recommended_crates: recommendedCrates,
    baseline_crates: baseline.crates,
    baseline_source: baseline.source,
    delta_crates: delta,
    alert_threshold_crates: threshold,
    alert: alertLevel !== "none",
    alert_level: alertLevel,
    alert_reasons: alertReasons,
    reasons,
  };
}

/** Sort key: |delta| vs the baseline, or the full recommendation when there is no baseline. */
export function alertMagnitude(p: ProductForecast): number {
  return p.delta_crates === null ? p.recommended_crates : Math.abs(p.delta_crates);
}

export function computeForecast(date: string, rows: readonly ForecastInputRow[], events: readonly CalendarEventRow[]): ForecastResult {
  const weekday = weekdayOf(date);
  const base = { date, weekday, day_of_week_factor: dayOfWeekFactorPercent(weekday) / 100, closures: upcomingClosures(date, events) };
  const closedEvent = events.find((e) => e.event_date === date && e.shops_closed);
  if (closedEvent) return { ...base, closed: { event_name: closedEvent.event_name }, products: [], alerts: [], skipped: rows.length };

  const considered = rows.filter((r) => r.grams_sold_7d > 0 || (r.used?.length ?? 0) > 0 || resolveBaseline(r).crates !== null);
  const products = considered.map((r) => forecastProduct(date, r, events)).sort((a, b) => a.product_name.localeCompare(b.product_name, "es"));
  const alerts = products
    .filter((p) => p.alert)
    .sort((a, b) => alertMagnitude(b) - alertMagnitude(a) || a.product_name.localeCompare(b.product_name, "es"));
  return { ...base, closed: null, products, alerts, skipped: rows.length - considered.length };
}
