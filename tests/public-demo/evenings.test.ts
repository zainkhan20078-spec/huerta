import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import type { DemoShop } from "@/lib/public-demo/engine";
import { loadDayClose } from "@/lib/day-close/data";
import { hiddenShortItems, typedFigureItems } from "@/lib/day-close/hidden-short";
import { forgottenNight } from "@/lib/public-demo/evenings";
import type { ServiceClient } from "@/lib/supabase/server";
import { Browser, closeAll, open, read, sql } from "./harness";

/** What stands behind the demo's "Cerrar tienda", at any hour. Invented figures. */

afterAll(closeAll);

/** A time of the clock in Zaragoza in winter. */
const at = (time: string) => Date.parse(`${time}:00+01:00`);

const BELOW_ZERO = `select count(*)::int as n from (
  select shop_id, product_id, created_at, sum(grams_delta) over (partition by shop_id, product_id order by created_at, id) as grams from public.inventory_ledger) x where grams < 0`;

interface Evening {
  day: string;
  shop: number;
  tickets: number;
  total: boolean;
  closed: boolean;
  drawer: string | null;
  difference: number | null;
}

/** The seven days before `today`, shop by shop. */
const evenings = (shop: DemoShop, today: string) =>
  sql<Evening>(
    shop,
    `select d::date::text as day, s.id as shop,
            (select count(*) from public.sales x where x.shop_id = s.id and (x.created_at at time zone 'Europe/Madrid')::date = d)::int as tickets,
            exists (select 1 from public.scale_bookings b where b.shop_id = s.id and b.day_to = d::date and b.replaced_at is null) as total,
            exists (select 1 from public.shop_closings c where c.shop_id = s.id and c.day = d::date and c.finished_at is not null) as closed,
            private.cash_result(s.id, d::date) ->> 'status' as drawer,
            (private.cash_result(s.id, d::date) ->> 'difference')::float8 as difference
       from generate_series('${today}'::date - 7, '${today}'::date - 1, '1 day') d, public.shops s order by 1, 2`,
  );

const MOMENTS = [
  ["on a Saturday at 04:00", "2027-01-23T04:00", "2027-01-22"],
  ["on a Saturday at 11:00", "2027-01-23T11:00", "2027-01-23"],
  ["on a Saturday at 21:40", "2027-01-23T21:40", "2027-01-23"],
  ["on a Monday morning before the shops open", "2027-01-25T07:00", "2027-01-25"],
  ["on a holiday", "2027-01-29T12:00", "2027-01-29"],
  ["on New Year's Day at 04:00", "2027-01-01T04:00", "2026-12-31"],
] as const;

describe("the evenings of the public demo", () => {
  it.each(MOMENTS)("are finished and add up %s", async (_, moment, appToday) => {
    const now = at(moment);
    const shop = await open(now);
    expect(await sql(shop, BELOW_ZERO)).toEqual([{ n: 0 }]);
    expect(await sql(shop, "select * from private.stock_levels_check()")).toEqual([]);

    const rows = await evenings(shop, appToday);
    // Days of trade among the seven: a holiday has no evening.
    const traded = rows.filter((r) => r.tickets > 0 || r.total || r.closed || r.drawer !== "none");
    const scale = traded.filter((r) => r.shop === 3);
    expect(scale.length).toBeGreaterThanOrEqual(5);
    expect(scale.every((r) => r.tickets === 0)).toBe(true);
    const without = scale.filter((r) => !r.total);
    const [{ events }] = await sql<{ events: Parameters<typeof forgottenNight>[0] }>(shop, "select coalesce(json_agg(json_build_object('date', event_date, 'closed', shops_closed)), '[]') as events from public.v_calendar_events");
    expect(without.map((r) => [r.day, r.closed, r.drawer])).toEqual([[forgottenNight(events, shop.day), false, "unknown"]]);
    for (const r of traded.filter((x) => x.shop !== 3)) expect([r.day, r.shop, r.tickets > 0, r.closed]).toEqual([r.day, r.shop, true, true]);
    for (const r of traded) {
      if (r.drawer === "none") expect(r.shop).toBe(2);
      else if (r.drawer !== "unknown") expect([r.day, r.shop, r.difference! >= -12 && r.difference! <= 3.05]).toEqual([r.day, r.shop, true]);
      // No verdict only where something is missing: Tienda 3's total that night, or in Tienda 2 the count of the evening before.
      if (r.drawer === "unknown") expect([r.day, r.shop === 2 || (r.shop === 3 && !r.total)]).toEqual([r.day, true]);
    }
    // Today is the visitor's.
    const [today] = await sql(
      shop,
      `select (select count(*) from public.scale_bookings where day_to >= '${appToday}')::int as totals,
              (select count(*) from public.cash_counts where day >= '${appToday}')::int as counts,
              (select count(*) from public.shop_closings where day >= '${appToday}')::int as closings`,
    );
    expect(today).toEqual({ totals: 0, counts: 0, closings: 0 });
  });

  it("have a month of drawers behind them, Tienda 2 short of two counts in it", async () => {
    const shop = await open(at("2027-01-23T11:00"));
    const months = await sql<{ month: string; shop: number; counted: number }>(shop, "select to_char(day, 'YYYY-MM') as month, shop_id as shop, count(*)::int as counted from public.cash_counts group by 1, 2 order by 1, 2");
    const december = months.filter((m) => m.month === "2026-12");
    expect(december.map((m) => m.shop)).toEqual([1, 2, 3]);
    expect(december[0].counted - december[1].counted).toBe(2);
    expect(december[0].counted).toBe(december[2].counted);
  });

  it("are written the same whether the server was there at the change of day or started after it", async () => {
    let clock = at("2027-01-23T21:40");
    const early = await open(() => clock);
    clock = at("2027-01-24T07:00");
    const fingerprint = `select (select json_agg(t order by t.shop_id, t.day_to) from (select b.shop_id, b.day_to, r.printed_total from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id) t) as totals,
                                (select json_agg(c order by c.shop_id, c.day) from (select shop_id, day, counted, card_total from public.cash_counts) c) as counts`;
    await read(new Browser().client(early).from("shops").select("id"));
    const late = await open(clock);
    expect(await sql(early, fingerprint)).toEqual(await sql(late, fingerprint));
  });
});

it("the drawers are counted at 21:00, but for the one counted twice, and no typed total differs from the tickets", async () => {
  const shop = await open(at("2027-01-23T11:00"));
  const made = await sql<{ made: string; n: number }>(shop, "select to_char(made_at at time zone 'Europe/Madrid', 'HH24:MI') as made, count(*)::int as n from public.cash_counts group by 1 order by 1");
  expect(made.map((m) => m.made)).toEqual(["21:00", "21:03", "21:14"]);
  for (const day of ["2027-01-20", "2027-01-21", "2027-01-22"]) {
    const view = await loadDayClose(new Browser().client(shop) as unknown as ServiceClient, day);
    expect([day, typedFigureItems(view.shops, view.drawer ?? [])]).toEqual([day, []]);
  }
});

describe("a visitor's evening", () => {
  const send = (browser: Browser, shop: DemoShop, kind: string, payload: object, occurred: number) =>
    read(browser.client(shop).rpc("submit_till_event", { p_event: { event_id: randomUUID(), kind, shop_id: 3, day: "2027-01-23", occurred_at: new Date(occurred).toISOString(), actor: "staff", device_id: "visitor", payload } }));
  const seen = async (browser: Browser, shop: DemoShop) => {
    const db = browser.client(shop);
    const bookings = await read<{ day_to: string }[]>(db.from("scale_bookings").select("day_to").eq("day_to", "2027-01-23"));
    const counts = await read<{ counted: string | number }[]>(db.from("cash_counts").select("counted").eq("day", "2027-01-23").eq("shop_id", 3));
    const closings = await read<{ finished_at: string | null }[]>(db.from("shop_closings").select("finished_at").eq("day", "2027-01-23").eq("shop_id", 3));
    return [bookings.length, counts.map((c) => Number(c.counted)), closings.filter((c) => c.finished_at !== null).length];
  };

  it("survives a reload on another instance, stays theirs, and is still there the next day", async () => {
    let clock = at("2027-01-23T21:40");
    const [one, other] = [await open(() => clock), await open(() => clock)];
    const [ana, ben] = [new Browser("1.1.1.1"), new Browser("2.2.2.2")];
    await send(ana, one, "scale_sales", { day_from: "2027-01-23", scales: [{ scale_no: 1, printed_total: 612.4, was_reset: true }] }, clock);
    await send(ana, one, "cash_count", { opening_float: 100, card_total: 300, bizum_total: 20, float_left: 100, counted: 390, counted_at: new Date(clock).toISOString() }, clock);
    await send(ana, one, "day_finish", {}, clock + 1_000);
    expect(await seen(ana, other)).toEqual([1, [390], 1]);
    expect(await seen(ben, other)).toEqual([0, [], 0]);
    // The next morning, and the next day of trade: the demo's own rows for the 23rd come in under the visitor's.
    for (const next of ["2027-01-24T07:00", "2027-01-25T10:00"]) {
      clock = at(next);
      const later = await open(() => clock);
      const [bookings, counts, closed] = await seen(ana, later);
      // Her total and her count stand over the ones the demo writes for that day.
      expect([next, bookings, counts, closed]).toEqual([next, expect.any(Number), expect.arrayContaining([390]), 1]);
      const standing = await read<{ day_to: string; replaced_at: string | null; scale_reports: unknown }[]>(ana.client(later).from("scale_bookings").select("day_to, replaced_at").eq("day_to", "2027-01-23").is("replaced_at", null));
      const [{ result }] = [{ result: standing.length }];
      expect([next, result]).toEqual([next, 1]);
    }
  });
});

it("Tienda 3 finds five new prices to key into its scales, four of fruit and vegetables and the cola, and the next order has a budget", async () => {
  const shop = await open(at("2027-01-23T11:00"));
  const [state] = await sql<{ prices: number; unchecked: number; overdue: boolean; budget: string; set: boolean }>(
    shop,
    `select jsonb_array_length(s -> 0 -> 'prices') as prices, (s -> 0 ->> 'unchecked')::int as unchecked, (s -> 0 ->> 'overdue')::boolean as overdue, b #>> '{order,budget}' as budget, (b #>> '{order,budget_set}')::boolean as set
       from public.scale_price_status() s, public.buying_inputs('2027-01-24') b`,
  );
  const { budget, ...list } = state;
  expect(list).toEqual({ prices: 5, unchecked: 0, overdue: false, set: true });
  expect([Number(budget) >= 850, Number(budget) <= 1000]).toEqual([true, true]);
});

it("shows, under «Por revisar», a Wednesday's shortage that a second count hid, and a scale's price of before", async () => {
  const shop = await open(at("2027-01-23T11:00"));
  const client = () => new Browser().client(shop) as unknown as ServiceClient;
  const wednesday = await loadDayClose(client(), "2027-01-20");
  // As the page puts it on top of the list.
  expect(hiddenShortItems(wednesday.shops, wednesday.drawer ?? [])).toMatchObject([{ reason: expect.stringMatching(/faltaban 20,00\s€\. Después, se cambió lo contado\. Ahora cuadra\./) }]);
  // A Thursday: the lines of the scale's paper were typed in, one of them at the price of before.
  const thursday = await loadDayClose(client(), "2027-01-21");
  expect(thursday.shops[2].state).toBe("detail");
  expect(thursday.review.filter((r) => r.kind === "off_list" && r.shopIndex === 2)).toMatchObject([{ title: expect.stringContaining("Patata"), reason: expect.stringContaining("al precio de antes") }]);
});
