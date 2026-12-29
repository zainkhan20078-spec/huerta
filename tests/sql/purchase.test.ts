import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import { adviceFor } from "@/lib/forecast/advice";
import { alertMagnitude, type ForecastResult } from "@/lib/forecast/advisor";
import { stillToSell } from "@/lib/forecast/closing-stock";
import { readAdvice } from "@/lib/forecast/data";
import { loadPurchase } from "@/lib/purchase/data";
import { purchaseGroups } from "@/lib/purchase/view";
import type { PurchaseView } from "@/lib/purchase/types";
import { purchaseWarnings, statusSentence } from "@/lib/purchase/words";
import { addDays } from "@/lib/time";
import { insertMovement, insertSale } from "../support/day-close-fixtures";
import { supabaseOver } from "../support/pglite-supabase";
import { asRole, createProduct, expectRpcError, rows, setupTestDb, value, type Db } from "./helpers";

/**
 * /admin/compra against the 04:30 message: the same day, moment and data must give the same
 * figures, on a plain weekday, a Friday, a day before closures, a closed day and both clock
 * changes, and whatever the tills. The production calendar migration provides the holidays.
 */

const db = setupTestDb();

interface Fixture {
  id: string;
  name: string;
}
const products: Fixture[] = [];

/** Madrid offset on a date: CET or CEST. */
function offset(date: string): string {
  return date >= "2027-03-28" && date < "2027-10-31" ? "+02:00" : "+01:00";
}

beforeAll(async () => {
  const specs = [
    { name: "Uva Blanca", category: "Fruta", crate: 5_000, perDay: 14_000 },
    { name: "Naranja", category: "Fruta", crate: 15_000, perDay: 30_000 },
    { name: "Lechuga", category: "Verdura", crate: 8_000, perDay: 7_000 },
    { name: "Patata", category: "Hortaliza", crate: 25_000, perDay: 41_000 },
    { name: "Nuez", category: "Frutos Secos", crate: 5_000, perDay: 900 },
  ];
  for (const s of specs) {
    const id = await createProduct(db(), { name: s.name, category: s.category, crateWeightGrams: s.crate, pricePerKg: 2 });
    products.push({ id, name: s.name });
  }
  await db().query("update public.feature_settings set enabled = true where key = 'till'");
  // From April to September the shops are closed, so that no day is missing.
  await db().query("insert into public.calendar_events (event_date, event_name, shops_closed) select d, 'Reforma', true from generate_series('2027-04-05'::date, '2027-09-30', '1 day') d");
  const closed = new Set((await rows<{ day: string }>(db(), "select event_date::text as day from public.v_calendar_events where shops_closed")).map((r) => r.day));
  // Every other day until early November every shop sells every product, a different amount each
  // day, and receives in the morning a little less than it sells.
  for (let date = "2027-02-01"; date <= "2027-11-05"; date = addDays(date, 1)) {
    if (closed.has(date)) continue;
    const factor = 70 + ((Number(date.slice(8)) * 7) % 60);
    for (const shop of [1, 2, 3]) {
      for (const [i, s] of specs.entries()) {
        const share = 72 + ((Number(date.slice(8)) * 13 + i * 5 + shop * 3) % 50);
        await insertMovement(db(), { shop, product: products[i].id, grams: Math.floor((s.perDay * share) / 300), type: "unloading", at: `${date}T08:00:00${offset(date)}` });
      }
      await insertSale(db(), {
        shop,
        at: `${date}T12:${String(10 + shop).padStart(2, "0")}:00${offset(date)}`,
        items: specs.map((s, i) => ({ product: products[i].id, grams: Math.floor((s.perDay * factor) / 300) + shop })),
      });
    }
  }
  // One shop starts with a little more, and all but the nuts have a usual order, so that surplus,
  // differences and "no usual order" all appear.
  for (const [i, p] of products.entries()) {
    await insertMovement(db(), { shop: 1 + (i % 3), product: p.id, grams: 11_000 + i * 1_000, type: "unloading", at: "2027-02-01T07:00:00+01:00" });
  }
  for (const [i, crates] of [6, 4, 1, 3].entries()) {
    await db().query("insert into public.purchase_baselines (product_id, weekday, baseline_crates) select $1, w, $2 from generate_series(0, 6) w", [products[i].id, crates]);
  }
});

interface Both {
  forecast: ForecastResult;
  text: string;
  screen: PurchaseView;
}

const moment = (date: string, time: string) => new Date(`${date}T${time}:00${offset(date)}`);

/** The message for `date` and the screen for `date`, both at `now`: by default when the message goes out. */
async function both(date: string, now = moment(date, "04:30"), on: Db = db()): Promise<Both> {
  const client = supabaseOver(on);
  const computed = await createMorningForecastJob(() => client, () => now).compute(date);
  const forecast = computed.payload.forecast as ForecastResult;
  const message = computed.message.text;
  const text = typeof message === "function" ? message("plain", "es") : message;
  return { forecast, text, screen: await loadPurchase(client, date, now) };
}

/** The products and crates the message names, in its order. */
const linesOf = (text: string) => [...text.matchAll(/^• (?:Compra )?(\d+) cajas? de (.+?)(?: en vez de \d+)?(?: — .*)?$/gm)].map((m) => ({ name: m[2], crates: Number(m[1]) }));

function expectSameFigures({ forecast, text, screen }: Both) {
  expect(screen.rows.map((r) => r.name).sort()).toEqual(forecast.products.map((p) => p.product_name).sort());
  for (const p of forecast.products) {
    const row = screen.rows.find((r) => r.id === p.product_id);
    expect(row, p.product_name).toMatchObject({
      crates: p.recommended_crates,
      needed: p.recommended_grams,
      usualCrates: p.baseline_crates,
      deltaCrates: p.delta_crates,
      stock: p.current_stock_grams + (row?.stillToSell ?? 0),
      usualPart: p.usual_part_grams,
      average: p.avg_daily_grams_7d,
      sold: p.grams_sold_7d,
      openDays: p.open_days_7d,
      weekdayFactor: p.day_of_week_factor,
      fiestaMultiplier: p.fiesta_multiplier,
      expected: p.expected_demand_grams,
    });
  }
  // Each line of the message is that product's figure on screen, and in its category the biggest change comes first too.
  const lines = linesOf(text);
  for (const line of lines) expect(line.crates, line.name).toBe(screen.rows.find((r) => r.name === line.name)?.crates);
  if (screen.gaps.nothingKnown) {
    // The usual order itself, all of it.
    expect(lines.map((l) => l.name).sort()).toEqual(screen.rows.filter((r) => r.crates > 0).map((r) => r.name).sort());
    return;
  }
  expect(lines.map((l) => l.name)).toEqual(forecast.alerts.map((p) => p.product_name));
  const rank = new Map(forecast.alerts.map((p) => [p.product_name, alertMagnitude(p)]));
  for (const { rows: group } of purchaseGroups(screen.rows, { list: "all", query: "" })) {
    const changes = group.flatMap((r) => rank.get(r.name) ?? []);
    expect(changes).toEqual([...changes].sort((a, b) => b - a));
  }
}

describe("the buying screen and the 04:30 message", () => {
  it.each([
    ["a plain Wednesday", "2027-02-10"],
    ["a Friday", "2027-02-12"],
    ["the day before Jueves and Viernes Santo", "2027-03-24"],
    ["the Monday after the clocks go forward", "2027-03-29"],
    ["the Sunday the clocks go forward", "2027-03-28"],
    ["the Sunday the clocks go back", "2027-10-31"],
    ["the Tuesday after the clocks go back", "2027-11-02"],
  ])("agree on %s (%s)", async (_label, date) => {
    const result = await both(date);
    expect(result.forecast.closed).toBeNull();
    expect(result.forecast.alerts.length).toBeGreaterThan(0);
    expectSameFigures(result);
  });

  it("agree that a closed day has nothing to buy", async () => {
    const result = await both("2027-03-25");
    expect(result.forecast.closed?.event_name).toBe("Jueves Santo");
    expect(result.screen).toMatchObject({ closed: "Jueves Santo", rows: [], nextOpenDay: "2027-03-27" });
    expect(result.text).toContain("Hoy cerrado");
  });

  it("says in plain Spanish why, and shows the closures and fiestas around the day", async () => {
    const before = await both("2027-03-24");
    expect(before.screen.calendar).toEqual([
      { date: "2027-03-25", names: ["Jueves Santo"], closed: true, weekly: false },
      { date: "2027-03-26", names: ["Viernes Santo"], closed: true, weekly: false },
    ]);
    expect(before.text).toContain("compra para 2 días más");
    expect(before.screen.nextOpenDay).toBe("2027-03-27");

    const friday = await both("2027-02-12");
    expect(friday.screen.rows.find((r) => r.name === "Lechuga")?.reasons).toContain("Viernes: se vende más");

    const pilar = await both("2027-10-07");
    expect(pilar.screen.rows.find((r) => r.name === "Naranja")?.reasons).toContain("Fiestas del Pilar en 2 días (sáb 9)");
  });

  it("neither presents the recorded stock as stock after a day without sales, nor takes it off", async () => {
    const date = "2027-02-10";
    await undone(async (tx) => {
      await openEveryDay(tx);
      await insertMovement(tx, { shop: 2, product: products[1].id, grams: 900_000, type: "unloading", at: `${date}T03:00:00${offset(date)}` });
      const known = await both(date, undefined, tx);
      expect(known.screen.rows.find((r) => r.name === "Naranja")).toMatchObject({ crates: 0, stockShown: "full" });

      await silence(tx, 2, "2027-02-06", "2027-02-06");
      const { forecast, screen } = await both(date, undefined, tx);
      const oranges = screen.rows.find((r) => r.name === "Naranja");
      expect(oranges?.stockByShop[1]).toBeNull();
      expect(oranges?.stockShown).toBe("partial");
      expect(oranges?.reasons.some((r) => r.includes("en stock"))).toBe(false);
      expect(oranges?.warnings).toContain("Stock desconocido en Shop 2: no se resta y puede sobrar");
      // The 900 kg nobody can vouch for no longer empty the order.
      expect(oranges?.crates).toBeGreaterThan(0);
      expect(oranges?.stock).toBe(forecast.products.find((p) => p.product_name === "Naranja")?.current_stock_grams);
    });
  });

  it.each([
    // The window's edges are Madrid midnights, also across the 23 and 25 hour days.
    ["2027-03-29", "2027-03-21T23:00:00Z", "2027-03-28T22:00:00Z"],
    ["2027-11-02", "2027-10-25T22:00:00Z", "2027-11-01T23:00:00Z"],
  ])("counts the 7 Madrid days before %s", async (date, start, end) => {
    await undone(async (tx) => {
      const id = await createProduct(tx, { name: `Borde ${date}`, pricePerKg: 2 });
      for (const [at, grams] of [
        [new Date(Date.parse(start) - 1000).toISOString(), 1],
        [start, 20],
        [new Date(Date.parse(end) - 1000).toISOString(), 300],
        [end, 4000],
      ] as const) {
        await insertSale(tx, { shop: 1, at, items: [{ product: id, grams }] });
      }
      const result = await both(date, undefined, tx);
      expect(result.screen.rows.find((r) => r.id === id)?.sold).toBe(320);
      expectSameFigures(result);
    });
  });
});

/** Changes made by `run` are undone afterwards. */
async function undone(run: (tx: Db) => Promise<void>): Promise<void> {
  await db().transaction(async (tx) => {
    await run(tx);
    await tx.rollback();
  });
}

/** Every shop has long said that it opens every day: a day without tickets is a day without a record. */
const openEveryDay = (on: Db) => on.query("update public.shops set closed_weekdays = '{}', closed_weekdays_since = '2027-01-01'");

/** Takes away a shop's tickets from one Madrid day to another, as if its scale had sold without a record. */
async function silence(on: Db, shop: number, from: string, to: string): Promise<void> {
  await on.query("set local session_replication_role = replica");
  for (const sql of [
    "delete from public.inventory_ledger where shop_id = $1 and movement_type = 'sale' and created_at between $2 and $3",
    "delete from public.sale_items where sale_id in (select id from public.sales where shop_id = $1 and created_at between $2 and $3)",
    "delete from public.sales where shop_id = $1 and created_at between $2 and $3",
  ]) await on.query(sql, [shop, moment(from, "00:00").toISOString(), moment(to, "23:59").toISOString()]);
  await on.query("set local session_replication_role = origin");
}

/** A till is on or off now, since a moment when there is one to tell. */
async function till(on: Db, shop: number, enabled: boolean, since?: Date): Promise<void> {
  await on.query("insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('till', $1, $2, 'owner')", [shop, enabled]);
  if (since) await on.query("insert into public.feature_setting_changes (key, shop_id, old_enabled, new_enabled, changed_by, changed_at) values ('till', $1, $2, $3, 'owner', $4)", [shop, !enabled, enabled, since.toISOString()]);
}

describe("the message and the screen say the same number at the same moment", () => {
  /** What each state does to the shops, given the day it is. */
  const STATES: Array<[label: string, change: (tx: Db, today: string) => Promise<void>, says: RegExp | null]> = [
    ["every till on", async () => undefined, null],
    [
      "every till off for weeks",
      async (tx, today) => {
        for (const shop of [1, 2, 3]) await till(tx, shop, false).then(() => silence(tx, shop, addDays(today, -21), addDays(today, 1)));
      },
      /^Faltan ventas por producto para calcular la compra: pide tu pedido habitual\.$/m,
    ],
    [
      "one till off for weeks",
      async (tx, today) => {
        await till(tx, 3, false);
        await silence(tx, 3, addDays(today, -21), addDays(today, 1));
      },
      /^Faltan ventas por producto de Shop 3: va con su parte de tu pedido habitual, y su stock no se resta\.$/m,
    ],
    [
      "one till switched off yesterday at noon",
      async (tx, today) => {
        await till(tx, 3, false, moment(addDays(today, -1), "13:00"));
        await silence(tx, 3, today, addDays(today, 1));
      },
      // In the week of two holidays it has only 3 whole days, too few for an average of its own.
      /^(No se sabe el stock de Shop 3: no se resta, así que puede sobrar|Faltan ventas por producto de Shop 3: va con su parte de tu pedido habitual, y su stock no se resta)\.$/m,
    ],
    [
      "one till switched back on yesterday morning",
      async (tx, today) => {
        await till(tx, 2, true, moment(addDays(today, -1), "10:00"));
        await silence(tx, 2, addDays(today, -21), addDays(today, -2));
      },
      /^Faltan ventas por producto de Shop 2: va con su parte de tu pedido habitual, y su stock no se resta\.$/m,
    ],
    [
      "one till switched back on five days ago",
      async (tx, today) => {
        await till(tx, 2, true, moment(addDays(today, -6), "22:00"));
        await silence(tx, 2, addDays(today, -21), addDays(today, -6));
      },
      /^(No se sabe el stock de Shop 2: no se resta, así que puede sobrar|Faltan ventas por producto de Shop 2: va con su parte de tu pedido habitual, y su stock no se resta)\.$/m,
    ],
    [
      "one till on and a day without its tickets",
      async (tx, today) => {
        await silence(tx, 1, addDays(today, -6), addDays(today, -6));
      },
      /^No se sabe el stock de Shop 1: no se resta, así que puede sobrar\.$/m,
    ],
  ];
  // A plain day, a Friday, two days before Jueves Santo, both clock changes and in the Pilar.
  const TODAYS = ["2027-02-23", "2027-03-12", "2027-03-23", "2027-03-28", "2027-10-07", "2027-10-30"];

  it.each(STATES)("with %s", async (_label, change, says) => {
    const seen = new Set<number>();
    for (const today of TODAYS) {
      await undone(async (tx) => {
        await openEveryDay(tx);
        await change(tx, today);
        // When the message goes out, and for tomorrow in the morning and once closed.
        for (const [day, time] of [[today, "04:30"], [addDays(today, 1), "11:00"], [addDays(today, 1), "21:30"]] as const) {
          const at = await both(day, moment(today, time), tx);
          expect(at.forecast.products.length, `${day} at ${time}`).toBeGreaterThan(3);
          expectSameFigures(at);
          for (const line of at.screen.rows) seen.add(line.crates);
          // What could not be worked out is said in the same words, and never as nothing to buy.
          const onScreen = [statusSentence(at.screen), ...purchaseWarnings(at.screen).map((w) => w.text)].join("\n");
          for (const note of at.text.split("\n\n").filter((p) => /^(Faltan ventas|No se sabe)/.test(p))) expect(onScreen).toContain(note);
          if (says === null) expect(at.text).not.toMatch(/^(Faltan ventas|No se sabe)/m);
          else {
            expect(at.text, `${day} at ${time}`).toMatch(says);
            if (at.screen.gaps.onUsual.length > 0) expect(at.text).not.toMatch(/cubre la demanda|sin ventas en 7 días/);
          }
          if (at.screen.gaps.nothingKnown) expect(at.screen.rows.map((r) => [r.name, r.crates])).toEqual([["Lechuga", 1], ["Naranja", 4], ["Patata", 3], ["Uva Blanca", 6]]);
        }
      });
    }
    expect(seen.size).toBeGreaterThan(3);
  }, 60_000);

  it("with one shop that does not open that day: neither its sales nor its stock count", async () => {
    const date = "2027-03-12";
    await undone(async (tx) => {
      const all = await both(date, undefined, tx);
      // At half past four nobody has sold anything that day; with a ticket the mark would be refused.
      for (const shop of [1, 2, 3]) await silence(tx, shop, date, date);
      await tx.query("insert into public.shop_closed_days (shop_id, day) values (2, $1)", [date]);
      const without = await both(date, undefined, tx);
      expectSameFigures(without);
      expect(without.screen.closedThatDay).toEqual(["Shop 2"]);
      const sold = ({ screen }: Both, name: string) => screen.rows.find((r) => r.name === name)?.sold ?? 0;
      // Each shop sells a third, but for a gram or two.
      expect(sold(without, "Patata") / sold(all, "Patata")).toBeCloseTo(2 / 3, 3);
      await tx.query("insert into public.shop_closed_days (shop_id, day) values (1, $1), (3, $1)", [date]);
      const nobody = await both(date, undefined, tx);
      expect(nobody.text).toBe("Hoy cerrado (no abre ninguna tienda). No hay recomendaciones de compra.");
      expect(nobody.screen).toMatchObject({ closed: "No abrió", rows: [] });
    });
  });

  it("and the evening's list is the next morning's message, whatever the tills", async () => {
    for (const [label, change] of STATES) {
      for (const today of ["2027-02-23", "2027-03-28", "2027-10-30"]) {
        await undone(async (tx) => {
          await openEveryDay(tx);
          await change(tx, today);
          const day = addDays(today, 1);
          const evening = await loadPurchase(supabaseOver(tx), day, moment(today, "21:30"));
          const morning = await both(day, moment(day, "04:30"), tx);
          const figures = (view: PurchaseView) => view.rows.map((r) => [r.name, r.crates, r.needed, r.stock, r.sold, r.openDays, r.usualPart]);
          expect([label, figures(evening)]).toEqual([label, figures(morning.screen)]);
          expect(evening.gaps).toEqual(morning.screen.gaps);
          expectSameFigures(morning);
        });
      }
    }
  }, 60_000);
});

describe("the list for tomorrow, read today", () => {
  /** Friday 5 November is the last day with sales; Saturday's list is read during it. */
  const TODAY = "2027-11-05";
  const TOMORROW = "2027-11-06";
  const at = (time: string) => moment(TODAY, time);

  const closes = (shop: number, weekdays: number[]) => db().query("select public.set_shop_closed_weekdays($1, $2)", [shop, weekdays]);
  afterEach(() => db().query("update public.shops set closed_weekdays = null"));

  it.each([
    ["every shop open", []],
    ["one shop resting that day", [6]],
  ])("is the 04:30 message's from closing time on, with %s", async (_label, weekdays) => {
    if (weekdays.length > 0) await closes(2, weekdays);
    const client = supabaseOver(db());
    const forecast = (await createMorningForecastJob(() => client, () => moment(TOMORROW, "04:30")).compute(TOMORROW)).payload.forecast as ForecastResult;
    const screen = await loadPurchase(client, TOMORROW, at("21:30"));
    expect(forecast.products.length).toBeGreaterThan(0);
    expect(screen.rows.map((r) => [r.id, r.crates, r.needed, r.stock, r.stillToSell]).sort()).toEqual(
      forecast.products.map((p) => [p.product_id, p.recommended_crates, p.recommended_grams, p.current_stock_grams, 0]).sort(),
    );
  });

  /** 20 kg a day in each shop on the six days open that week (Todos los Santos is not), and all of it sold. On Friday 40 kg come in and 13 are sold by eleven. */
  async function cucumbers(name: string, shops: number[]): Promise<string> {
    const id = await createProduct(db(), { name, category: "Hortaliza", crateWeightGrams: 5_000, pricePerKg: 2 });
    for (const shop of shops) {
      for (let day = addDays(TODAY, -7); day < TODAY; day = addDays(day, 1)) {
        if (day === "2027-11-01") continue;
        await insertMovement(db(), { shop, product: id, grams: 20_000, type: "unloading", at: `${day}T08:00:00${offset(day)}` });
        await insertSale(db(), { shop, at: `${day}T12:30:00${offset(day)}`, items: [{ product: id, grams: 20_000 }] });
      }
      await insertMovement(db(), { shop, product: id, grams: 40_000, type: "unloading", at: `${TODAY}T08:00:00${offset(TODAY)}` });
      await insertSale(db(), { shop, at: `${TODAY}T10:00:00${offset(TODAY)}`, items: [{ product: id, grams: 13_000 }] });
    }
    return id;
  }
  const rowAt = async (id: string, time: string) => (await loadPurchase(supabaseOver(db()), TOMORROW, at(time))).rows.find((r) => r.id === id);

  it("subtracts before that only what will be left at closing", async () => {
    const id = await cucumbers("Pepino", [1]);
    // 26 kg are expected on a Friday: 13 still to sell of the 27 there are, 14 left at closing. Saturday
    // is to have 120 / 6 × 1.30 × 1.10 = 28.6 kg.
    expect(await rowAt(id, "11:20")).toMatchObject({ sold: 120_000, openDays: 6, stock: 27_000, stillToSell: 13_000, needed: 14_600, crates: 3 });
    // Closed without having sold them there is enough, and the week is the one that ends today.
    expect(await rowAt(id, "21:30")).toMatchObject({ sold: 113_000, openDays: 6, stock: 27_000, stillToSell: 0, needed: 0, crates: 0 });
  });

  it("leaves a shop that rests that day out of it, this afternoon's sales included", async () => {
    const id = await cucumbers("Pepino de dos tiendas", [1, 2]);
    // Both open on Saturday: 54 kg, 26 still to sell, and twice the demand.
    expect(await rowAt(id, "11:20")).toMatchObject({ stock: 54_000, stillToSell: 26_000 });
    await closes(2, [6]);
    // Shop 2 rests: its 27 kg do not count, so neither do the 13 it has to sell. The figures are shop 1's alone.
    expect(await rowAt(id, "11:20")).toMatchObject({ stock: 27_000, stillToSell: 13_000, needed: 14_600, crates: 3 });
  });

  it("counts on shops that sell on their day off to go on selling, one of them or all", async () => {
    const id = await cucumbers("Pepino de un viernes", [1]);
    for (const resting of [[1], [1, 2, 3]]) {
      for (const shop of resting) await closes(shop, [5]);
      // It is a Friday like any other: 13 of its 26 kg are still to sell. Else all 27 it has would count as left over, and one crate be bought.
      expect(await rowAt(id, "11:20"), `resting: ${resting}`).toMatchObject({ sold: 120_000, openDays: 6, stock: 27_000, stillToSell: 13_000, needed: 14_600, crates: 3 });
    }
  });

  it("expects of the shops together what the formula expects of today", async () => {
    // Monday 11 October: shop 1 rests on Tuesday and Wednesday and did not sell on them; shop 2 rests on Friday
    // and did, so it was open; shop 3 rests today.
    const cases: Array<{ today: string; rests: Array<[number, number[]]>; sellsAllTheSame?: boolean }> = [
      { today: TODAY, rests: [] },
      { today: TODAY, rests: [[2, [5]]] },
      { today: TODAY, rests: [[2, [5]]], sellsAllTheSame: true },
      { today: "2027-10-11", rests: [[1, [2, 3]], [2, [5]], [3, [1]]] },
    ];
    for (const { today, rests, sellsAllTheSame = false } of cases) await undone(async (tx) => {
      const client = supabaseOver(tx);
      const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
      for (const [shop, weekdays] of rests) {
        await tx.query("select public.set_shop_closed_weekdays($1, $2)", [shop, weekdays]);
        if (weekdays.includes(weekday) && !sellsAllTheSame) await silence(tx, shop, today, today);
      }
      if (today === "2027-10-11") await silence(tx, 1, "2027-10-05", "2027-10-06");
      const read = await readAdvice(client, today, moment(today, "07:00"));
      const { result, shops } = adviceFor(read);
      expect(shops.filter((s) => !s.opensThen).map((s) => s.id)).toEqual(sellsAllTheSame ? [] : rests.filter(([, weekdays]) => weekdays.includes(weekday)).map(([shop]) => shop));
      const together = new Map<string, number>();
      for (const shop of shops) {
        for (const [product, grams] of stillToSell(read.products, { date: today, events: read.calendar }, { ...shop, soldToday: new Map() })) together.set(product, (together.get(product) ?? 0) + grams);
      }
      const expected = result.products.filter((p) => p.expected_demand_grams > 0);
      expect(expected.length, today).toBeGreaterThan(4);
      // To the gram, but for the rounding of each shop.
      for (const p of expected) expect(Math.abs((together.get(p.product_id) ?? 0) - p.expected_demand_grams), `${p.product_name}, ${today}`).toBeLessThanOrEqual(2);
    });
  });
});

describe("stock_history", () => {
  it("answers only the service role and rejects a bad range", async () => {
    await expect(asRole(db(), "authenticated", { app_role: "owner" }, (tx) => tx.query("select public.stock_history('2027-01-01', '2027-01-07')"))).rejects.toThrow(
      /permission denied/,
    );
    await expectRpcError(value(db(), "public.stock_history('2027-01-07', '2027-01-01')"), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.stock_history('2027-01-01', '2027-06-01')"), "INVALID_PAYLOAD");
    expect(await rows(db(), "select 1 from pg_proc where proname = 'stock_history'")).toHaveLength(1);
  });
});
