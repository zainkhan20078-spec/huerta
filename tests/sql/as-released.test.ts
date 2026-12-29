import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { closesWeekly } from "@/lib/closing-days";
import { loadClosingDays, loadNotOpened } from "@/lib/closing-days-data";
import { SHOP_IDS, type ShopId } from "@/lib/contracts";
import { loadDayClose } from "@/lib/day-close/data";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { readAdvice } from "@/lib/forecast/data";
import { shopFacts } from "@/lib/forecast/shop-facts";
import { stillSelling } from "@/lib/forecast/whole-days";
import { shopDayState, ShopDaysSchema } from "@/lib/shop-day";
import { loadPartDays } from "@/lib/shop-facts";
import { addDays, madridParts, madridToday } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createTestDb, migrationFiles, rows, setNow, value } from "./helpers";

/**
 * The files from 20261229 on teach the database units, shelf counts, typed scale totals and a tablet's
 * queue. A shop that uses none of it must not notice. So the same weeks, made of the same calls at the
 * same moments, are lived in a database of the release and in one with the new files as well: every
 * answer, every row and every figure must be the same.
 *
 * The clock and the random ids of both are set (createTestDb's `clock`), so weeks take seconds and both
 * write the very same rows.
 *
 * On the way the new database answers two questions the app also answers for itself, and must agree:
 * whose stock is not known (stock_currency's `unknown`, for the day close and the buying advice), and
 * what is known of a shop's day (shop_day_sales).
 */

const FIRST_NEW_FILE = "supabase/migrations/20261229";
const HISTORIES = [
  { seed: 1, from: "2026-10-14", days: 16 }, // the clocks change on Sunday 25 October
  { seed: 2, from: "2026-12-01", days: 16 }, // two holidays, 7 and 8 December
  { seed: 3, from: "2027-01-02", days: 16 },
];

function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)], chance: (p: number) => next() < p };
}

/** The same whatever order the database puts keys and rows in. */
function canonical(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonical).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (typeof x !== "object" || x === null || x instanceof Date) return x;
  return Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canonical(v)]));
}

/** Keys an answer may have gained: absent before, and saying "nothing" for a shop that weighs everything and counts nothing. */
const GAINED = { units_amount: null, in_units: null, out_units: null, from_remaining_units: null, to_remaining_units: null, counts: [], units: null, other_price_differences: [], sold_by: "weight" };

function withoutGained(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(withoutGained);
  if (typeof x !== "object" || x === null || x instanceof Date) return x;
  return Object.fromEntries(Object.entries(x).flatMap(([k, v]) => {
    if (k in GAINED) {
      expect(v, k).toEqual(GAINED[k as keyof typeof GAINED]);
      return [];
    }
    // Where the stock is not current the new database says so; the figures stay.
    return k === "basis" || k === "unknown" ? [] : [[k, withoutGained(v)]];
  }));
}

/**
 * day_close also says what each shop and product sold, word for word as the single sources do, and
 * what a count or a restart changed in the stock's own row: the grams that stand among the other movements.
 */
function releasedClose(close: Record<string, unknown>): unknown {
  const without = (x: object, keys: readonly string[]) => Object.fromEntries(Object.entries(x).filter(([k]) => !keys.includes(k)));
  const counted = (close.other_movements as { shop_id: number; product_id: string; kind: string; grams: number }[]).filter((m) => m.kind === "count");
  const stock = (close.stock as { shop_id: number; product_id: string; count_grams: number }[]).map((row) => {
    expect(row.count_grams).toBe(counted.find((m) => m.shop_id === row.shop_id && m.product_id === row.product_id)?.grams ?? 0);
    return without(row, ["count_grams"]);
  });
  return { ...without(close, ["days", "products_sold"]), stock };
}

/**
 * Three faults of the release are cured (stock-rule.test.ts shows each on both). Two are kept out of these weeks: a
 * shop's day off never changes, and a sale from before a restart does not arrive after it. The third shows here: a
 * restart's own day can now be one without sales. Kept out as well: approving a transfer from a till whose
 * stock is not known, which the release refused.
 */
function withoutRestartDay(answer: { shops: Array<{ gap_before: string | null; gap_on_day: boolean; restart_day: string | null; restarted: boolean }> }) {
  return { ...answer, shops: answer.shops.map((s) => ({ ...s, gap_before: s.gap_before === s.restart_day ? null : s.gap_before, gap_on_day: s.gap_on_day && !s.restarted })) };
}

/** A day of stock_history also says what a count or a restart changed; the rest of the row is as it was. */
function releasedHistory(history: { days: Array<Record<string, unknown>> }) {
  return { ...history, days: history.days.map((day) => Object.fromEntries(Object.entries(day).filter(([k]) => k !== "count_grams"))) };
}

const MINUTE = 60_000;
const PRICES = ["1.50", "2.25", "3.90"];

class Weeks {
  readonly seen = { calls: 0, refused: 0, figures: 0, stockAnswers: 0, stockUnknown: 0, states: new Set<string>() };
  private now = 0;
  private calls = 0;
  private revision = 0;
  private readonly products: string[] = [];
  private readonly drafts: Array<{ line: string; left: number; events: string[] }> = [];
  private readonly pending: Array<{ id: string; from: ShopId; product: string }> = [];
  private readonly tills: Array<{ shop: ShopId; at: number; on: boolean }> = [];
  private readonly restarted = new Map<ShopId, number>();
  private readonly daysOff = new Map<ShopId, readonly number[]>();
  private readonly r;

  constructor(
    private readonly released: PGlite,
    private readonly next: PGlite,
    private readonly history: (typeof HISTORIES)[number],
  ) {
    this.r = prng(history.seed);
  }

  private at(day: string, minute: number): number {
    const noon = Date.parse(`${day}T12:00:00Z`);
    return noon - (madridParts(new Date(noon)).hour * 60 - minute) * MINUTE;
  }

  private tillOn(shop: ShopId, at: number): boolean {
    return this.tills.filter((t) => t.shop === shop && t.at <= at).at(-1)?.on ?? false;
  }

  /** The same question or order to both, at the same moment. */
  private async both<T>(expression: string, params: unknown[] = [], cured: (answer: T) => unknown = (answer) => answer): Promise<T | null> {
    this.calls += 1;
    const answers = [];
    for (const db of [this.released, this.next]) {
      await setNow(db, new Date(this.now).toISOString(), `${this.history.seed}:${this.calls}`);
      answers.push(await value<T>(db, expression, params).then((ok) => ({ ok }), (err: { message: string; detail?: string }) => ({ refused: err.message, detail: err.detail })));
    }
    const [before, after] = answers;
    const where = `seed ${this.history.seed}, ${new Date(this.now).toISOString()}: ${expression} ${JSON.stringify(params)}`;
    expect(canonical(withoutGained("ok" in after ? { ok: cured(after.ok) } : after)), where).toEqual(canonical(before));
    this.seen.calls += 1;
    if ("refused" in before) this.seen.refused += 1;
    return "ok" in before ? before.ok : null;
  }

  private async switchTill(shop: ShopId, enabled: boolean | null): Promise<void> {
    const state = await this.both<{ revision: number }>("public.set_feature_settings($1::jsonb, $2, 'owner')", [JSON.stringify([{ key: "till", shop_id: shop, enabled }]), this.revision]);
    if (state) this.revision = state.revision;
    this.tills.push({ shop, at: this.now, on: enabled ?? false });
  }

  private async begin(): Promise<void> {
    this.now = this.at(addDays(this.history.from, -1), 7 * 60);
    for (const [i, name] of ["Naranja", "Tomate Daniela", "Patata", "Kiwi", "Uva Blanca"].entries()) {
      const id = await this.both<string>("(private.upsert_product($1, $2::public.product_category, $3, $4))::text", [name, i % 2 ? "Hortaliza" : "Fruta", 2000 + i * 1500, PRICES[i % 3]]);
      this.products.push(id!);
    }
    await this.switchTill(1, true);
    await this.switchTill(2, true);
    await this.deliver();
    await this.publish();
  }

  private async deliver(): Promise<void> {
    const { r } = this;
    const lines = [...new Set([r.pick(this.products), r.pick(this.products), r.pick(this.products)])];
    const names = await rows<{ id: string; name: string; crate: number }>(this.released, "select id::text, name, default_crate_weight_grams as crate from public.products where id = any ($1::uuid[]) order by name", [lines]);
    // Now and then something new, also of the kinds whose IVA the next version will ask about.
    if (r.chance(0.3)) names.push({ id: "", name: `Novedad ${this.calls}`, crate: 3000 });
    const category = () => r.pick(["Fruta", "Verdura", "Frutos Secos", "Otros"]);
    const payload = {
      supplier: { name: "Frutas de Prueba", tax_id: null }, invoice_number: `F-${this.calls}`, invoice_date: madridToday(new Date(this.now)), source_image_paths: [],
      lines: names.map((p) => {
        const crates = r.int(2, 14);
        return { product_name: p.name, category_bracket: category(), crates_bought: crates, total_weight_grams: crates * p.crate + r.int(-40, 40), cost_per_kg: r.int(50, 200) / 100, markup_percent: 35, final_retail_price_per_kg: Number(r.pick(PRICES)), needs_review: false, raw_product_name: p.name, brand_name: null };
      }),
    };
    const made = await this.both<{ lines: Array<{ invoice_line_id: string; crates_bought: number }> }>("public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify(payload)]);
    for (const [i, line] of (made?.lines ?? []).entries()) this.drafts.push({ line: line.invoice_line_id, left: payload.lines[i].crates_bought, events: [] });
    for (let n = 0; n < 5; n += 1) await this.unload();
  }

  private async unload(): Promise<void> {
    if (this.drafts.length === 0) return;
    const draft = this.r.pick(this.drafts);
    const crates = this.r.int(1, Math.max(1, draft.left + (this.r.chance(0.1) ? 3 : 0)));
    const event = await this.both<{ unloading_event_id: string }>("public.record_unloading_event($1::uuid, $2::smallint, $3)", [draft.line, this.r.pick(SHOP_IDS), crates]);
    if (!event) return; // more than there were
    draft.left -= crates;
    draft.events.push(event.unloading_event_id);
    if (this.r.chance(0.15)) {
      await this.both("public.delete_unloading_event($1::uuid)", [draft.events.pop()]);
      draft.left += crates;
    }
  }

  private async publish(): Promise<void> {
    const batch = this.drafts.splice(0, this.r.int(1, this.drafts.length));
    if (batch.length === 0) return;
    const items = batch.map((d) => ({ invoice_line_id: d.line, markup_percent: 35, final_retail_price_per_kg: Number(this.r.pick(PRICES)), is_promo: this.r.chance(0.2) }));
    await this.both("public.publish_invoice_lines($1::jsonb)", [JSON.stringify(items)]);
    if (this.r.chance(0.2)) await this.both("public.publish_invoice_lines($1::jsonb)", [JSON.stringify(items)]); // pressed twice
  }

  private async sell(): Promise<void> {
    const { r } = this;
    const shop = r.pick(SHOP_IDS);
    // Some arrive days later, from a tablet that had no Wi-Fi.
    const soldAt = this.now - (r.chance(0.12) ? r.int(1, 3 * 24 * 60) : r.int(0, 3)) * MINUTE;
    if (!this.tillOn(shop, soldAt) || madridParts(new Date(soldAt)).hour < 8 || soldAt <= (this.restarted.get(shop) ?? 0)) return;
    const items = Array.from({ length: r.int(1, 4) }, () => ({ product_id: r.pick(this.products), grams_sold: r.int(20, 4000), price_per_kg: Number(r.pick(PRICES)) }));
    const id = await this.both<string>("gen_random_uuid()::text");
    const sale = [shop, r.pick(["cash", "card", "bizum"]), JSON.stringify(items), id, new Date(soldAt).toISOString()];
    for (let n = r.chance(0.1) ? 2 : 1; n > 0; n -= 1) await this.both("public.record_sale($1::smallint, $2::public.payment_method, $3::jsonb, $4::uuid, $5::timestamptz, 'tablet')", sale);
  }

  private async something(): Promise<void> {
    const { r } = this;
    const shop = r.pick(SHOP_IDS);
    const product = r.pick(this.products);
    const what = r.int(0, 99);
    if (what < 52) return this.sell();
    if (what < 62) {
      const waste = [await this.both<string>("gen_random_uuid()::text"), shop, product, r.int(1, 3000)];
      for (let n = r.chance(0.2) ? 2 : 1; n > 0; n -= 1) await this.both("public.record_spoilage($1::uuid, $2::smallint, $3::uuid, $4, 'golpeada')", waste);
      return;
    }
    if (what < 68) {
      const asked = await this.both<{ transfer: { id: string } }>("public.request_stock_transfer($1::smallint, $2::smallint, $3::uuid, $4, 'Caja')", [shop, (shop % 3) + 1, product, r.int(1, 3)]);
      if (asked) this.pending.push({ id: asked.transfer.id, from: shop, product });
      return;
    }
    if (what < 74 && this.pending.length > 0) {
      const [{ id, from, product }] = this.pending.splice(r.int(0, this.pending.length - 1), 1);
      await setNow(this.next, new Date(this.now).toISOString());
      const known = (await value(this.next, "public.product_stock($1::smallint, $2) ->> 'basis'", [from, product])) === "current";
      await this.both(r.chance(0.8) && (known || !this.tillOn(from, this.now)) ? "public.approve_stock_transfer($1::uuid)" : "public.reject_stock_transfer($1::uuid)", [id]);
      return;
    }
    if (what < 79) return this.deliver();
    if (what < 82) return this.unload();
    if (what < 88) return this.publish();
    if (what < 91) {
      const request = await this.both<string>("gen_random_uuid()::text");
      const item = { product_name: r.chance(0.5) ? "Kiwi" : `Caja suelta ${this.calls}`, category_bracket: "Otros", crates_per_shop: { "1": 1, "2": r.int(0, 2), "3": 1 }, total_weight_grams: 12_000, cost_per_kg: 1.1, markup_percent: 35, final_retail_price_per_kg: 2, crate_weight_grams: 4_000 };
      for (let n = r.chance(0.3) ? 2 : 1; n > 0; n -= 1) await this.both("public.create_manual_item_once($1::uuid, $2::jsonb)", [request, JSON.stringify(item)]);
      return;
    }
    if (what < 94) return this.switchTill(shop, r.pick([true, true, false, null]));
    if (what < 96) {
      const daysOff = this.daysOff.get(shop) ?? r.pick([[0], [0], [], [0, 1]]);
      this.daysOff.set(shop, daysOff);
      await this.both("public.set_shop_closed_weekdays($1::smallint, $2::smallint[])", [shop, daysOff]);
      return;
    }
    if (what < 98) {
      await this.both("public.mark_shop_not_opened($1::smallint, $2::date, $3)", [shop, addDays(madridToday(new Date(this.now)), -r.int(0, 4)), r.chance(0.8)]);
      return;
    }
    if (what < 99) {
      await this.both("public.restart_shop_stock($1::smallint)", [shop]);
      this.restarted.set(shop, this.now);
    }
  }

  /** Every figure the app asks the database for. */
  private async figures(): Promise<void> {
    const today = madridToday(new Date(this.now));
    const list = (sql: string) => `(select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from ${sql} x)`;
    for (const day of new Set([today, addDays(today, -1), addDays(today, -this.r.int(2, 9))])) {
      await this.both("public.day_close($1::date)", [day], releasedClose);
      expect(await value(this.next, "(select x -> 'days' = public.shop_day_sales($1::date, $1::date) and x -> 'products_sold' = public.product_day_sales($1::date) from public.day_close($1::date) x)", [day])).toBe(true);
      await this.both("public.stock_currency($1::date)", [day], withoutRestartDay);
      for (const report of ["report_sales_by_product_shop", "daily_spoilage", "daily_price_mismatches", "forecast_inputs"]) await this.both(list(`public.${report}($1::date)`), [day]);
    }
    await this.both("public.stock_history($1::date, $2::date)", [addDays(today, -14), today], releasedHistory);
    for (const report of ["daily_shop_sales", "daily_costed_sales"]) await this.both(list(`public.${report}($1::date, $2::date)`), [addDays(today, -7), today]);
    for (const view of ["v_shop_live_inventory", "v_daily_shop_sales", "v_calendar_events"]) await this.both(list(`public.${view}`));
    await this.both("public.till_snapshot()");
    this.seen.figures += 1;
  }

  /** What the new database says of stock and of days, beside what the app works out for itself. */
  private async answers(): Promise<void> {
    const now = new Date(this.now);
    const today = madridToday(now);
    const client = supabaseOver(this.next);
    await setNow(this.next, now.toISOString());
    const switches = await loadFeatureOverrides(client);
    const tillOff = (shop: number) => !isOn(switches, "till", shop as ShopId);
    interface Currency {
      unknown: Array<{ shop_id: number; product_id: string; opening: boolean; closing: boolean }>;
    }

    for (const day of new Set([today, addDays(today, -1), addDays(today, -this.r.int(2, 12))])) {
      const { unknown } = await value<Currency>(this.next, "public.stock_currency($1::date)", [day]);
      const view = await loadDayClose(client, day, { now, openDay: day === today });
      for (const product of view.products) {
        product.stock.forEach((known, i) => {
          const shop = i + 1;
          const said = unknown.find((u) => u.shop_id === shop && u.product_id === product.id);
          const where = `seed ${this.history.seed}, ${now.toISOString()}: ${product.name} in ${shop} on ${day}`;
          expect({ opening: !(said?.opening ?? false), closing: !(said?.closing ?? false) }, where).toEqual(known);
          this.seen.stockAnswers += 1;
          if (said) this.seen.stockUnknown += 1;
        });
      }
    }

    // The buying advice, while the shops sell. A till off is enough for it; the last hour of a day counts here as in the day close.
    if (stillSelling(now)) {
      const { unknown } = await value<Currency>(this.next, "public.stock_currency($1::date)", [today]);
      for (const facts of shopFacts(await readAdvice(client, addDays(today, 1), now)).filter((s) => s.tillOn)) {
        for (const product of this.products) {
          expect(facts.stockOf(product) === null, `advice, seed ${this.history.seed}, ${now.toISOString()}: ${product} in ${facts.id}`).toBe(unknown.some((u) => u.shop_id === facts.id && u.product_id === product && u.closing));
        }
      }
    }

    // What is known of each day, and its money: shop_day_sales against the functions the screens read today.
    const from = addDays(today, -7);
    const [closing, notOpened, partDays] = await Promise.all([loadClosingDays(client), loadNotOpened(client, from, today), loadPartDays(client, switches)]);
    const holidays = new Set((await rows<{ day: string }>(this.next, "select event_date::text as day from public.calendar_events where shops_closed")).map((h) => h.day));
    const money = await rows<{ day: string; shop_id: number; tickets: number; revenue: string; gross_margin_eur: string | null }>(this.next, "select day::text, shop_id, tickets::int, revenue, gross_margin_eur from public.daily_shop_sales($1::date, $2::date)", [from, today]);
    const costed = await rows<{ day: string; shop_id: number; cost_known_revenue: string; margin: string; lines_without_cost: number }>(this.next, "select day::text, shop_id, cost_known_revenue, margin, lines_without_cost from public.daily_costed_sales($1::date, $2::date)", [from, today]);
    for (const d of ShopDaysSchema.parse(await value(this.next, "public.shop_day_sales($1::date, $2::date)", [from, today]))) {
      const is = (row: { day: string; shop_id: number }) => row.day === d.day && row.shop_id === d.shop_id;
      const sold = money.find(is);
      const cost = costed.find(is);
      const state = shopDayState({
        tickets: sold?.tickets ?? 0,
        closed: holidays.has(d.day) || closesWeekly(closing, d.shop_id, d.day) || notOpened.some(is),
        // From half past nine on, a till without a ticket is no longer one that has not sold yet.
        running: d.day === today && stillSelling(now) && !tillOff(d.shop_id) && !partDays.some(is),
      });
      const notYet = state === "not_yet" ? 0 : null;
      const where = `seed ${this.history.seed}, ${now.toISOString()}: shop ${d.shop_id} on ${d.day}`;
      const known = sold !== undefined && cost !== undefined && sold.gross_margin_eur !== null;
      expect([d.state, d.part_day, d.revenue, d.tickets, d.lines_without_cost, d.gross_margin_eur, d.margin?.toFixed(6) ?? null, d.cost_known_revenue], where).toEqual([
        state, partDays.some(is), sold ? Number(sold.revenue) : notYet, sold?.tickets ?? notYet, cost?.lines_without_cost ?? 0,
        known ? Number(sold.gross_margin_eur) : notYet, known ? Number(cost.margin).toFixed(6) : (notYet?.toFixed(6) ?? null), known ? Number(cost.cost_known_revenue) : notYet,
      ]);
      this.seen.states.add(d.state);
    }
  }

  /** Every row of every table the release has, in the columns it has. */
  private async tables(): Promise<void> {
    const columns = await rows<{ table: string; list: string }>(
      this.released,
      `select c.table_name as table, string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position) as list
         from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
        where c.table_schema = 'public' and t.table_type = 'BASE TABLE' group by 1 order by 1`,
    );
    for (const { table, list } of columns) {
      const read = (db: PGlite) => rows(db, `select ${list} from public.${table} order by ${list}`);
      expect(await read(this.next), `seed ${this.history.seed}: table ${table}`).toEqual(await read(this.released));
    }
    expect(await rows(this.next, "select * from private.stock_levels_check()")).toEqual([]);
  }

  async live(): Promise<Weeks["seen"]> {
    await this.begin();
    for (let n = 0; n < this.history.days; n += 1) {
      const day = addDays(this.history.from, n);
      const minutes = Array.from({ length: 26 }, () => this.r.int(5 * 60, 23 * 60)).sort((a, b) => a - b);
      const looks = new Set([this.r.int(0, 25), this.r.int(0, 25)]);
      for (const [i, minute] of minutes.entries()) {
        this.now = this.at(day, minute) + i; // never twice the same moment
        await this.something();
        if (looks.has(i)) await this.answers();
      }
      this.now = this.at(day, 23 * 60 + 30);
      await this.figures();
      await this.answers();
    }
    await this.tables();
    return this.seen;
  }
}

describe("a shop that uses nothing new", () => {
  it("answers about it as if nothing had been written", async () => {
    const db = await createTestDb({ seed: false });
    try {
      const today = madridToday();
      expect(await value(db, "public.scale_price_status()")).toMatchObject([1, 2, 3].map((shop_id) => ({ shop_id, confirmed_at: null, prices: [], unchecked: 0, overdue: false })));
      expect(await value(db, "public.buying_inputs($1)", [today])).toMatchObject({ order: { budget: null, budget_set: false, last_budget: null, updated_at: null, lines: [] }, detail_days: [], counts: [], shops: [], usual: [], set_by_hand: {}, costs: [] });
    } finally {
      await db.close();
    }
  });

  it("gets the release's answers, rows and figures from a database with the new files", { timeout: 600_000 }, async () => {
    const total = { calls: 0, refused: 0, figures: 0, stockAnswers: 0, stockUnknown: 0, states: new Set<string>() };
    for (const history of HISTORIES) {
      const [released, next] = [await createTestDb({ clock: true, files: migrationFiles().filter((f) => f < FIRST_NEW_FILE) }), await createTestDb({ clock: true })];
      try {
        const seen = await new Weeks(released, next, history).live();
        for (const key of ["calls", "refused", "figures", "stockAnswers", "stockUnknown"] as const) total[key] += seen[key];
        for (const state of seen.states) total.states.add(state);
      } finally {
        await released.close();
        await next.close();
      }
    }
    // The weeks do contain what they are meant to compare.
    expect(total.calls).toBeGreaterThan(2_000);
    expect(total.refused).toBeGreaterThan(30);
    expect(total.stockUnknown).toBeGreaterThan(200);
    expect(total.stockAnswers - total.stockUnknown).toBeGreaterThan(200);
    expect([...total.states].sort()).toEqual(["closed", "detail", "missing", "not_yet"]);
  });
});
