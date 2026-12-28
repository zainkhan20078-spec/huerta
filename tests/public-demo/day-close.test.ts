import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closingDaysUnset } from "@/lib/closing-days";
import { loadDayClose } from "@/lib/day-close/data";
import type { DayCloseView } from "@/lib/day-close/types";
import { loadPurchase } from "@/lib/purchase/data";
import type { ServiceClient } from "@/lib/supabase/server";
import { addDays, madridParts, madridToday } from "@/lib/time";
import { rows } from "../sql/helpers";
import { clientFor, count, loadedDemo, scalar } from "./harness";

/**
 * "Cierre" and "Compra" on the demo's invented week, read by the app's own loaders. The day
 * close compares the stock with independent records (deliveries by when they were posted,
 * transfers by when they were approved, tickets by when they arrived), so the simulator has to
 * date every one of them in the past, not only the stock.
 */

let pg: PGlite;
let client: ServiceClient;
const today = madridToday();
const week = Array.from({ length: 7 }, (_, i) => addDays(today, -7 + i));
let closed: string[];
const days = new Map<string, DayCloseView>();
const openDays = () => week.filter((d) => !closed.includes(d)).map((d) => ({ day: d, view: days.get(d)! }));

beforeAll(async () => {
  pg = await loadedDemo();
  client = clientFor(pg) as unknown as ServiceClient;
  closed = (await rows<{ d: string }>(pg, "select event_date::text as d from public.calendar_events where shops_closed")).map((r) => r.d);
  for (const day of week) days.set(day, await loadDayClose(client, day));
}, 600_000);
afterAll(async () => {
  await pg?.close();
});

describe("the day close", () => {
  it("adds up to the gram on every day of trade, in the three shops", () => {
    expect(openDays().length).toBeGreaterThanOrEqual(5);
    for (const { day, view } of openDays()) {
      expect([day, view.checks]).toEqual([day, { verdict: "balanced", rowsChecked: expect.any(Number), rowsWithDifference: 0, moneyGaps: [] }]);
      expect(view.checks.rowsChecked).toBeGreaterThan(300);
      expect([day, view.products.flatMap((p) => p.gaps)]).toEqual([day, []]);
    }
  });

  it("knows the stock of every product, and says nothing arrived late or is still unpublished", () => {
    for (const { day, view } of openDays()) {
      expect([day, view.kilos.leftOut, view.shops.map((s) => s.state)]).toEqual([day, [], ["detail", "detail", "detail"]]);
      expect([day, view.lateSales.tickets, view.unpublished]).toEqual([day, 0, []]);
    }
  });

  it("gives every day something to look at: a count below zero, sell-outs, waste and an old price", () => {
    for (const [i, { day, view }] of openDays().entries()) {
      const kinds = new Set(view.review.map((r) => r.kind));
      expect([day, [...kinds].filter((k) => ["money", "difference", "no_detail", "unpublished"].includes(k))]).toEqual([day, []]);
      // The products planned to sell out get no delivery that morning, and the history starts with
      // empty shelves: on its first day they have nothing to sell.
      const planned = i === 0 ? (["negative", "high_waste", "off_list"] as const) : (["negative", "sold_out", "high_waste", "off_list"] as const);
      for (const kind of planned) expect([day, kind, kinds.has(kind)]).toEqual([day, kind, true]);
    }
  });

  it("shows a holiday as closed, not as a day without data", () => {
    for (const day of week.filter((d) => closed.includes(d))) {
      expect([day, days.get(day)!.shops.map((s) => s.state)]).toEqual([day, ["closed", "closed", "closed"]]);
    }
  });
});

/** 21:45 in Madrid on a day, in winter or summer time. */
function closingTime(day: string): Date {
  const winter = new Date(`${day}T20:45:00Z`);
  return madridParts(winter).hour === 21 ? winter : new Date(winter.getTime() - 3_600_000);
}

// After closing, when the advice is final and the owner uses it. Just after the morning delivery the
// shelves are full, and what to buy for tomorrow may well be nothing. PGlite's now() follows Date.
describe("the buying screen after closing", () => {
  let evening: PGlite;
  let client: ServiceClient;
  beforeAll(async () => {
    vi.useFakeTimers({ now: closingTime(today), toFake: ["Date"] });
    evening = await loadedDemo();
    client = clientFor(evening) as unknown as ServiceClient;
  }, 600_000);
  afterAll(async () => {
    vi.useRealTimers();
    await evening?.close();
  });

  it("has a full week behind tomorrow's advice, with every stock known", async () => {
    let day = addDays(today, 1);
    while (closed.includes(day)) day = addDays(day, 1);
    const view = await loadPurchase(client, day, new Date());
    expect(view.missingSales).toEqual([]);
    expect(view.rows.length).toBeGreaterThan(80);
    expect(view.rows.filter((r) => r.stockShown !== "full")).toEqual([]);
    // How many depends on the week each database invents.
    expect(view.rows.filter((r) => r.crates > 0).length).toBeGreaterThan(0);
    // The usual order is a little off on purpose, so there is a difference to explain.
    expect(view.rows.filter((r) => r.deltaCrates !== null && r.deltaCrates !== 0).length).toBeGreaterThan(10);
  });

  it("does not ask every visitor which days the shops close", async () => {
    const view = await loadPurchase(client, addDays(today, 1), new Date());
    expect([closingDaysUnset(view.closingDays), view.adjusted]).toEqual([false, false]);
  });
});

describe("a demo nobody opened for more than a week", () => {
  it("starts again on the next visit, instead of leaving days that look like missing sales", async () => {
    await pg.exec(`
      update public.products set current_retail_price_per_kg = 55 where name = 'Naranja';
      update public.shops set closed_weekdays = '{1,2,3}' where id = 1;
      update public.public_demo_state set simulated_until = now() - interval '9 days', last_tick_at = now() - interval '9 days' where id`);
    expect(await scalar<string>(pg, "public.public_demo_tick(60)->>'status'")).toBe("ok");
    expect(await scalar<number>(pg, "(select current_retail_price_per_kg::float from public.products where name = 'Naranja')")).toBeLessThan(5);
    expect(await count(pg, "shops", "closed_weekdays = '{}'")).toBe(3);
    // From the first of the last 7 days again: the next visits fill in the rest, as on the first one.
    expect(await scalar<boolean>(pg, "(select min(created_at) < now() - interval '6 days' from public.sales)")).toBe(true);
    expect(await count(pg, "sales")).toBeLessThan(200);
    expect(await scalar<boolean>(pg, "public.public_demo_marker()")).toBe(true);
  });

  it("goes on with a week it has begun, whatever the hour", async () => {
    // One visit fills in part of the first day, and by the afternoon that is more than 7 x 24 hours ago.
    await pg.exec(`update public.public_demo_state
                     set last_tick_at = null,
                         simulated_until = ((now() at time zone 'Europe/Madrid')::date - 7)::timestamp at time zone 'Europe/Madrid' + interval '1 minute'
                   where id`);
    const lastReset = () => scalar<string>(pg, "(select last_reset_at::text from public.public_demo_state)");
    const before = await lastReset();
    expect(await scalar<string>(pg, "public.public_demo_tick(20)->>'status'")).toBe("ok");
    expect(await lastReset()).toBe(before);
  });
});
