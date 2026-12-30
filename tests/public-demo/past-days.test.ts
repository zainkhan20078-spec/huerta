import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadDayClose } from "@/lib/day-close/data";
import { loadPosInventory } from "@/lib/pos/queries";
import type { DemoShop } from "@/lib/public-demo/engine";
import { hasScaleProducts } from "@/lib/public-demo/scale-products-day";
import { isClosed, tradeUpTo, type DemoShopData, type TradeRows } from "@/lib/public-demo/trade";
import { loadPurchase } from "@/lib/purchase/data";
import type { ServiceClient } from "@/lib/supabase/server";
import { addDays, madridParts, madridToday } from "@/lib/time";
import { Browser, closeAll, open, read, sql } from "./harness";

/**
 * A day that is over stays as it was, however late it is looked at, although every server makes the
 * week behind it anew every morning. And what waits for the manager can be approved at any hour.
 * First the invented trade alone, on every day of the calendar; then some days as a visitor sees them.
 */

/** From when this was repaired to the last day in the calendar of holidays. */
const FIRST = "2026-12-28";
const LAST = "2027-12-31";
const WEEK = 7;

/** What the engine gives the generator. */
const given = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("@/lib/public-demo/trade", async (original) => {
  const real = await original<typeof import("@/lib/public-demo/trade")>();
  return { ...real, tradeUpTo: (...args: Parameters<typeof tradeUpTo>) => real.tradeUpTo(...((given.data = args[0]), args)) };
});

let data: DemoShopData;
let calendar: DemoShopData["events"];
/** As the engine reads it on that day: 40 days back and 20 ahead. */
const dataOn = (day: string): DemoShopData => ({ ...data, events: calendar.filter((e) => e.date >= addDays(day, -40) && e.date <= addDays(day, 20)) });
const tradingDays = (from: string, to: string) => Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 }, (_, i) => addDays(from, i)).filter((day) => !isClosed(calendar, day));
const nextOpen = (day: string) => tradingDays(addDays(day, 1), addDays(day, 5))[0];

beforeAll(async () => {
  const shop = await open();
  data = given.data as DemoShopData;
  calendar = await sql(shop, "select event_date::text as date, demand_multiplier::float8 as multiplier, affected_categories as categories, affected_product_ids as \"productIds\", shops_closed as closed from public.v_calendar_events");
});
afterAll(closeAll);

interface DayMade {
  figures: { tickets: number; cents: number; sold: number; wasted: number; received: number; moved: number; opening: number; closing: number };
  /** Every row of the day, with its number, id and moment, and the stock of every product and shop. Slow. */
  everything: () => string;
}

interface Waiting {
  product: string;
  grams: number;
  /** The least that the giving shop has from the opening to the closing of the day. */
  least: number;
}

/** Tienda 3 sells on its own scale: its ledger only gathers from the start of the history, and no screen says it is stock. */
const kept = (stock: ReadonlyMap<string, number>) => [...stock].filter(([key]) => !key.startsWith("3 "));
const total = (stock: ReadonlyMap<string, number>) => kept(stock).reduce((a, [, grams]) => a + grams, 0);
const exact = (stock: ReadonlyMap<string, number>) => JSON.stringify(kept(stock).filter(([, grams]) => grams !== 0).sort());

/** The week behind `current` and that day itself, as they are made on `current`, and the requests that wait. */
function madeOn(current: string): { days: Map<string, DayMade>; waiting: Waiting[] } {
  const slots = [...tradeUpTo(dataOn(current), current)];
  const [stock, days] = [new Map<string, number>(), new Map<string, DayMade>()];
  const waiting: (Waiting & { key: string })[] = [];
  for (let first = 0; first < slots.length; ) {
    const day = madridParts(new Date(slots[first].at)).date;
    const evening = slots[first].at + 12 * 3_600_000;
    const ofDay = slots.slice(first).filter((slot) => slot.at < evening);
    first += ofDay.length;
    const move = (row: TradeRows["inventory_ledger"][number]) => stock.set(`${row[1]} ${row[2]}`, (stock.get(`${row[1]} ${row[2]}`) ?? 0) + Number(row[3]));
    // What was there when the history begins is what the day opens with.
    const counted = ofDay[0].rows.inventory_ledger.filter((row) => row[4] === "count");
    ofDay[0].rows.inventory_ledger.splice(0, counted.length);
    counted.forEach(move);
    // The packaged goods likewise, in units.
    ofDay[0].rows.unit_ledger = ofDay[0].rows.unit_ledger.filter((row) => row[4] !== "count");
    const opening = new Map(stock);
    const grams: Record<string, number> = { sale: 0, spoilage: 0, unloading: 0, transfer_in: 0, transfer_out: 0 };
    let [tickets, cents] = [0, 0];
    for (const { rows } of ofDay) {
      for (const row of rows.inventory_ledger) {
        move(row);
        grams[String(row[4])] += Math.abs(Number(row[3]));
      }
      tickets += rows.sales.length;
      for (const row of rows.sales) cents += Math.round(Number(row[2]) * 100);
      for (const row of rows.stock_transfers) if (row[6] === "pending") waiting.push({ product: String(row[3]), grams: Number(row[5]), least: Infinity, key: `${row[1]} ${row[3]}` });
      for (const w of waiting) w.least = Math.min(w.least, stock.get(w.key)!);
    }
    const closing = new Map(stock);
    days.set(day, {
      figures: { tickets, cents, sold: grams.sale, wasted: grams.spoilage, received: grams.unloading, moved: grams.transfer_in, opening: total(opening), closing: total(closing) },
      everything: () => {
        // The answer to a request comes the next morning: it is no figure of the day.
        for (const row of ofDay[0].rows.stock_transfers) if (row[6] === "rejected") [row[6], row[8]] = ["pending", null];
        return createHash("sha1").update([JSON.stringify(ofDay), exact(opening), exact(closing)].join("\n")).digest("hex");
      },
    });
  }
  return { days, waiting };
}

describe("the invented trade", () => {
  it("never changes a day that is over, and always has two requests that can be approved at any hour", { timeout: 180_000 }, () => {
    const [figures, everything] = [new Map<string, DayMade["figures"]>(), new Map<string, string>()];
    const views = { nextMorning: 0, weekLater: 0 };
    for (const current of tradingDays(FIRST, addDays(LAST, WEEK))) {
      const { days, waiting } = madeOn(current);
      for (const [day, made] of days) {
        if (!figures.has(day)) figures.set(day, made.figures);
        expect([day, "seen on", current, made.figures]).toEqual([day, "seen on", current, figures.get(day)]);
        const [nextMorning, weekLater] = [nextOpen(day) === current, tradingDays(day, addDays(day, WEEK)).at(-1) === current];
        if (day === current) everything.set(day, made.everything());
        else if (everything.has(day) && (nextMorning || weekLater)) {
          expect([day, "seen on", current, made.everything()]).toEqual([day, "seen on", current, everything.get(day)]);
          views.nextMorning += Number(nextMorning);
          views.weekLater += Number(weekLater);
        }
      }
      expect([current, waiting.length, new Set(waiting.map((w) => w.product)).size]).toEqual([current, 2, 2]);
      for (const w of waiting) expect([current, w, w.least >= w.grams]).toEqual([current, w, true]);
    }
    const all = tradingDays(FIRST, LAST).length;
    expect(all).toBeGreaterThan(340);
    expect([views.nextMorning >= all, views.weekLater >= all]).toEqual([true, true]);
  });

  it("gives every row a number and an id of its own", () => {
    for (const current of [FIRST, "2027-04-01", "2027-10-09", LAST]) {
      const ids = { rows: 0, ledger: new Set<unknown>(), uuids: new Set<unknown>() };
      for (const { rows } of tradeUpTo(dataOn(current), current)) {
        for (const [table, list] of Object.entries(rows)) {
          for (const [id] of list) (table === "inventory_ledger" ? ids.ledger : ids.uuids).add(table === "inventory_ledger" ? id : `${table} ${id}`);
          ids.rows += list.length;
        }
      }
      expect([current, ids.ledger.size + ids.uuids.size]).toEqual([current, ids.rows]);
    }
  });

  it("is as quick to make at the end of the calendar as at its beginning", () => {
    // How often the catalogue is asked what a product sells: once or twice for each day a product lives through.
    const work = (current: string) => {
      let asked = 0;
      const products = data.products.map((p) => ({ ...p, get dailyGrams() { asked++; return p.dailyGrams; } }));
      for (const slot of tradeUpTo({ ...dataOn(current), products }, current)) void slot;
      return asked;
    };
    const [first, last] = [work("2027-01-14"), work("2027-12-30")];
    expect(first).toBeGreaterThan(0);
    expect(last).toBeLessThan(first * 1.25);
  });
});

/** Milliseconds of a time of the clock in Zaragoza. */
function at(day: string, time: string): number {
  const utc = Date.parse(`${day}T${time}:00Z`);
  return utc - (madridParts(new Date(`${day}T12:00:00Z`)).hour - 12) * 3_600_000;
}
const clientOf = (browser: Browser, shop: DemoShop) => browser.client(shop) as unknown as ServiceClient;
/**
 * "Cierre" of `day` as the page reads it at `now`: everything but whether the day is still today's, and
 * the crates of the delivery that waits to be priced. The engine has one such delivery, always dated on
 * the current day, so it is only ever in that day's list. It is no stock until it is priced.
 */
async function closeOf(browser: Browser, shop: DemoShop, day: string, now: number) {
  const { openDay, unpublished, products, review, shops, ...view } = await loadDayClose(clientOf(browser, shop), day, { openDay: day === madridToday(new Date(now)), now: new Date(now) });
  void [openDay, unpublished];
  // The demo's shops begin a week before today, whatever today is. No screen says that date: only whether the day is before it.
  const known = shops.map(({ record: { first_record, ...record }, ...s }) => ({ ...s, record, before_the_first: first_record === null || day < first_record }));
  return { ...view, shops: known, review: review.filter((r) => r.kind !== "unpublished"), products: products.map((p) => ({ ...p, unpublishedCrates: [] })) };
}

type Closing = Awaited<ReturnType<typeof closeOf>>;
/** What no evening changes: the products, the kilos and the two shops with a till. Tienda 3's total comes with the next day. */
const ofTheDay = ({ products, kilos, shops }: Closing) => ({
  // By id: their order goes by what all three shops took.
  products: [...products].sort((a, b) => a.id.localeCompare(b.id)).map(({ id, name, shops: cells, stock }) => ({ id, name, shops: cells.slice(0, 2), stock: stock.slice(0, 2) })).filter((p) => p.shops.some((s) => s.opening || s.received || s.transferIn || s.closing || s.sold)),
  kilos: kilos.shops.slice(0, 2),
  shops: shops.slice(0, 2),
});

/** Ends of seasons and of the year, days before holidays, and an ordinary Tuesday. */
const SAMPLE = ["2026-12-31", "2027-01-30", "2027-03-09", "2027-06-30", "2027-10-11"];

describe("a visitor", () => {
  it.each(SAMPLE)("reads the same closing of %s in the evening, the next morning and a week later", async (day) => {
    let clock = at(day, "20:31");
    const evening = await open(() => clock);
    const nobody = new Browser();
    const closed = await closeOf(nobody, evening, day, clock);
    expect(closed.checks).toMatchObject({ verdict: "unchecked", rowsWithDifference: 0 });
    expect(closed.shops.map((s) => s.state)).toEqual(["detail", "detail", "missing"]);
    clock = at(day, "23:50");
    expect(await closeOf(nobody, evening, day, clock)).toEqual(closed);
    let written: Closing | undefined;
    for (const later of [at(nextOpen(day), "09:05"), at(nextOpen(day), "13:30"), at(addDays(day, WEEK), "20:00")]) {
      const read = await closeOf(nobody, await open(later), day, later);
      expect(ofTheDay(read)).toEqual(ofTheDay(closed));
      expect(read.shops[2].state).toBe(hasScaleProducts(day) ? "detail" : "total");
      // Once the evening is written it stays as it is.
      expect(read.shops).toEqual((written ??= read).shops);
    }
  });

  it.each(SAMPLE)("who sold, threw away, published and approved in the evening of %s reads the same closing the next day", async (day) => {
    const evening = at(day, "21:30");
    const [shop, ana] = [await open(evening), new Browser()];
    const db = ana.client(shop);
    const { rows } = await read<{ rows: { shop_id: number; product_id: string; remaining_grams: number }[] }>(db.rpc("inventory_snapshot"));
    const most = rows.filter((r) => r.shop_id === 1).reduce((a, b) => (b.remaining_grams > a.remaining_grams ? b : a)).product_id;
    await read(db.rpc("record_sale", { p_sale_id: crypto.randomUUID(), p_shop_id: 1, p_payment_method: "cash", p_items: [{ product_id: most, grams_sold: 1230, price_per_kg: 1.5 }], p_sold_at: new Date(evening).toISOString(), p_device_id: "till" }));
    await read(db.rpc("record_spoilage", { p_event_id: crypto.randomUUID(), p_shop_id: 1, p_product_id: most, p_grams: 400 }));
    const drafts = await read<{ id: string; final_retail_price_per_kg: number; markup_percent: number }[]>(db.from("invoice_lines").select("id, final_retail_price_per_kg, markup_percent").eq("status", "draft"));
    await read(db.rpc("publish_invoice_lines", { p_items: drafts.map((d) => ({ invoice_line_id: d.id, markup_percent: d.markup_percent, final_retail_price_per_kg: d.final_retail_price_per_kg, is_promo: false })) }));
    const waiting = await read<{ id: string }[]>(db.from("stock_transfers").select("id").eq("status", "pending"));
    const { transfer } = await read<{ transfer: { id: string } }>(db.rpc("request_stock_transfer", { p_from_shop_id: 1, p_to_shop_id: 3, p_product_id: most, p_crates_requested: 1, p_requested_by: "Caja" }));
    for (const { id } of [...waiting, transfer]) await read(db.rpc("approve_stock_transfer", { transfer_id: id }));

    const mine = await closeOf(ana, shop, day, evening);
    expect(mine.checks).toMatchObject({ verdict: "unchecked", rowsWithDifference: 0 });
    expect(mine).not.toEqual(await closeOf(new Browser(), shop, day, evening));
    for (const later of [at(nextOpen(day), "09:05"), at(nextOpen(day), "20:29")]) expect(ofTheDay(await closeOf(ana, await open(later), day, later))).toEqual(ofTheDay(mine));
  });

  it.each(SAMPLE)("can approve both requests when the shops open on %s, at midday, just before they close and at night", async (day) => {
    let clock = 0;
    let shop: DemoShop | undefined;
    for (const time of ["09:00", "13:57", "20:29", "23:50"]) {
      clock = at(day, time);
      shop ??= await open(() => clock);
      const db = new Browser().client(shop);
      const waiting = await read<{ id: string }[]>(db.from("stock_transfers").select("id").eq("status", "pending"));
      expect([time, waiting.length]).toEqual([time, 2]);
      for (const { id } of waiting) expect([time, await read(db.rpc("approve_stock_transfer", { transfer_id: id }))]).toMatchObject([time, { status: "approved", already_resolved: false }]);
    }
  });

  it("finds what nobody answered turned down when the shops open again, and two new requests", async () => {
    const [today, tomorrow] = ["2027-03-09", "2027-03-10"];
    const waiting = async (browser: Browser, shop: DemoShop) => (await read<{ id: string }[]>(browser.client(shop).from("stock_transfers").select("id").eq("status", "pending").order("requested_at"))).map((t) => t.id);
    const [evening, nobody, ana] = [await open(at(today, "22:00")), new Browser(), new Browser()];
    const asked = await waiting(nobody, evening);
    // Until the last minute they wait, and whoever approves one was in time.
    const early = at(tomorrow, "08:59");
    const morning = await open(early);
    expect(await waiting(ana, morning)).toEqual(asked);
    await read(ana.client(morning).rpc("approve_stock_transfer", { transfer_id: asked[0] }));

    const later = await open(at(tomorrow, "09:05"));
    const answers = async (browser: Browser) =>
      (await read<{ status: string; resolved_at: string }[]>(browser.client(later).from("stock_transfers").select("status, resolved_at").in("id", asked).order("requested_at"))).map((t) => [t.status, Date.parse(t.resolved_at)]);
    const turnedDown = ["rejected", at(tomorrow, "09:00")];
    expect(await answers(nobody)).toEqual([turnedDown, turnedDown]);
    expect(await answers(ana)).toEqual([["approved", early], turnedDown]);
    const fresh = await waiting(nobody, later);
    expect([fresh.length, fresh.filter((id) => asked.includes(id))]).toEqual([2, []]);
  });
});

describe("a product whose season is over", () => {
  it.each([["2026-12-31", 12, 1], ["2027-01-30", 1, 2], ["2027-10-30", 10, 11]])("is on no screen of today after %s, and still in what was sold that day", async (last, before, after) => {
    const months = new Map(data.products.map((p) => [p.id, p.months]));
    const inSeason = (id: string, month: number) => months.get(id)?.includes(month) ?? true;
    const gone = data.products.filter((p) => inSeason(p.id, before) && !inSeason(p.id, after));
    expect(gone.length).toBeGreaterThan(1);

    // The last day of trade of the month may be followed by a holiday or a day of the same month.
    const lastDay = tradingDays(last, addDays(last, 3)).filter((d) => Number(d.slice(5, 7)) === before).at(-1)!;
    const today = nextOpen(lastDay);
    const now = at(today, "12:00");
    const shop = await open(now);
    const client = clientOf(new Browser(), shop);
    const till = await loadPosInventory(client, { role: "owner" } as never, new Date(now));
    const buying = await loadPurchase(client, addDays(today, 1), new Date(now));
    const close = await loadDayClose(client, today);
    const shown = [...till.products.map((p) => p.id), ...till.inventory.map((r) => r.product_id), ...till.transfers.map((t) => t.product_id), ...buying.rows.map((r) => r.id), ...close.products.filter((p) => p.shops.slice(0, 2).some((s) => s.opening || s.received || s.transferIn || s.closing || s.sold)).map((p) => p.id)];
    expect(shown.length).toBeGreaterThan(400);
    expect(gone.filter((p) => shown.includes(p.id)).map((p) => p.name)).toEqual([]);

    const past = await loadDayClose(client, lastDay);
    const sold = (id: string) => past.products.find((p) => p.id === id)?.shops.reduce((sum, s) => sum + s.sold, 0) ?? 0;
    for (const p of gone) expect([p.name, sold(p.id) > 0]).toEqual([p.name, true]);
    // Nothing of it is left, in any shop with a till.
    for (const p of gone) expect([p.name, past.products.find((x) => x.id === p.id)?.shops.slice(0, 2).map((s) => s.closing)]).toEqual([p.name, [0, 0]]);
  });
});
