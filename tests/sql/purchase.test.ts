import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import { alertMagnitude, computeForecast, type ForecastResult } from "@/lib/forecast/advisor";
import { stillToSell } from "@/lib/forecast/closing-stock";
import { loadForecastInputs } from "@/lib/forecast/data";
import { loadPurchase, readPurchase } from "@/lib/purchase/data";
import { openToday } from "@/lib/purchase/open-today";
import { purchaseGroups } from "@/lib/purchase/view";
import type { PurchaseView } from "@/lib/purchase/types";
import { addDays } from "@/lib/time";
import { insertMovement, insertSale } from "../support/day-close-fixtures";
import { supabaseOver } from "../support/pglite-supabase";
import { asRole, createProduct, expectRpcError, rows, setupTestDb, value } from "./helpers";

/**
 * /admin/compra against the 04:30 message: the same day and data must give the same
 * figures, on a plain weekday, a Friday, a day before closures, a closed day and both
 * clock changes. The production calendar migration provides the holidays.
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
  // Every shop sells every product every day from mid February to early November 2027,
  // a different amount each weekday, and receives a little less than it sells.
  for (let date = "2027-02-01"; date <= "2027-11-05"; date = addDays(date, 1)) {
    if (!["2027-02", "2027-03", "2027-10", "2027-11"].includes(date.slice(0, 7))) continue;
    const factor = 70 + ((Number(date.slice(8)) * 7) % 60);
    for (const shop of [1, 2, 3]) {
      await insertSale(db(), {
        shop,
        at: `${date}T12:${String(10 + shop).padStart(2, "0")}:00${offset(date)}`,
        items: specs.map((s, i) => ({ product: products[i].id, grams: Math.floor((s.perDay * factor) / 300) + shop })),
      });
    }
  }
  // Stock on hand and one usual order, so differences and "no usual order" both appear.
  for (const [i, p] of products.entries()) {
    await insertMovement(db(), { shop: 1 + (i % 3), product: p.id, grams: 9_000_000 + i * 1_000, type: "unloading", at: "2027-01-15T08:00:00+01:00" });
    await insertMovement(db(), { shop: 2, product: p.id, grams: 40_000 + i * 1_500, type: "unloading", at: "2027-01-15T08:00:00+01:00" });
  }
  await db().query(
    `insert into public.purchase_baselines (product_id, weekday, baseline_crates)
     select $1, w, 4 from generate_series(0, 6) w`,
    [products[1].id],
  );
});

interface Both {
  forecast: ForecastResult;
  text: string;
  screen: PurchaseView;
}

/** The 04:30 job of `date` and the screen for `date` read at that moment. */
async function both(date: string): Promise<Both> {
  const client = supabaseOver(db());
  const job = createMorningForecastJob(() => client);
  const computed = await job.compute(date);
  const forecast = computed.payload.forecast as ForecastResult;
  const message = computed.message.text;
  const text = typeof message === "function" ? message("plain", "es") : message;
  const screen = await loadPurchase(client, date, new Date(`${date}T04:30:00${offset(date)}`));
  return { forecast, text, screen };
}

function expectSameFigures({ forecast, text, screen }: Both) {
  expect(screen.rows.map((r) => r.name).sort()).toEqual(forecast.products.map((p) => p.product_name).sort());
  for (const p of forecast.products) {
    const row = screen.rows.find((r) => r.id === p.product_id);
    expect(row, p.product_name).toMatchObject({
      crates: p.recommended_crates,
      needed: p.recommended_grams,
      usualCrates: p.baseline_crates,
      deltaCrates: p.delta_crates,
      stock: p.current_stock_grams,
      average: p.avg_daily_grams_7d,
      sold: p.grams_sold_7d,
      openDays: p.open_days_7d,
      weekdayFactor: p.day_of_week_factor,
      fiestaMultiplier: p.fiesta_multiplier,
      expected: p.expected_demand_grams,
    });
  }
  // Each line of the message is that product's figure on screen, and in its category the biggest change comes first too.
  const lines = [...text.matchAll(/^• Compra (\d+) cajas? de (.+?)(?: en vez de \d+)?(?: — .*)?$/gm)].map((m) => ({ name: m[2], crates: Number(m[1]) }));
  expect(lines).toEqual(forecast.alerts.map((p) => ({ name: p.product_name, crates: p.recommended_crates })));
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

  it("does not present the recorded stock as stock after days without sales", async () => {
    // Deliveries on 15 January and no sales until February: shop 2's oranges cannot be known.
    const { forecast, screen } = await both("2027-02-10");
    const oranges = screen.rows.find((r) => r.name === "Naranja");
    expect(oranges?.stockByShop[1]).toBeNull();
    expect(oranges?.stockShown).toBe("partial");
    expect(oranges?.reasons.some((r) => r.includes("en stock"))).toBe(false);
    expect(oranges?.warnings).toContain("Stock desconocido en Shop 2: la cuenta resta lo registrado y puede salir corta");
    // The arithmetic is still the message's.
    expect(oranges?.stock).toBe(forecast.products.find((p) => p.product_name === "Naranja")?.current_stock_grams);
  });

  it.each([
    // The window's edges are Madrid midnights, also across the 23 and 25 hour days.
    ["2027-03-29", "2027-03-21T23:00:00Z", "2027-03-28T22:00:00Z"],
    ["2027-11-02", "2027-10-25T22:00:00Z", "2027-11-01T23:00:00Z"],
  ])("counts the 7 Madrid days before %s", async (date, start, end) => {
    const id = await createProduct(db(), { name: `Borde ${date}`, pricePerKg: 2 });
    for (const [at, grams] of [
      [new Date(Date.parse(start) - 1000).toISOString(), 1],
      [start, 20],
      [new Date(Date.parse(end) - 1000).toISOString(), 300],
      [end, 4000],
    ] as const) {
      await insertSale(db(), { shop: 1, at, items: [{ product: id, grams }] });
    }
    const result = await both(date);
    expect(result.screen.rows.find((r) => r.id === id)?.sold).toBe(320);
    expectSameFigures(result);
  });
});

describe("the list for tomorrow, read today", () => {
  /** Friday 5 November is the last day with sales; Saturday's list is read during it. */
  const TODAY = "2027-11-05";
  const TOMORROW = "2027-11-06";
  const at = (time: string) => new Date(`${TODAY}T${time}:00${offset(TODAY)}`);

  const closes = (shop: number, weekdays: number[]) => db().query("select public.set_shop_closed_weekdays($1, $2)", [shop, weekdays]);
  afterEach(() => db().query("update public.shops set closed_weekdays = null"));

  it.each([
    ["every shop open", []],
    ["one shop resting that day", [6]],
  ])("is the 04:30 message's from closing time on, with %s", async (_label, weekdays) => {
    if (weekdays.length > 0) await closes(2, weekdays);
    const client = supabaseOver(db());
    const forecast = (await createMorningForecastJob(() => client).compute(TOMORROW)).payload.forecast as ForecastResult;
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
    // is to have 113 / 6 × 1.30 × 1.10 = 26.932 kg.
    expect(await rowAt(id, "11:20")).toMatchObject({ stock: 27_000, stillToSell: 13_000, needed: 12_932, crates: 3 });
    // Closed without having sold them, there is enough.
    expect(await rowAt(id, "21:30")).toMatchObject({ stock: 27_000, stillToSell: 0, needed: 0, crates: 0 });
  });

  it("leaves a shop that rests that day out of it, this afternoon's sales included", async () => {
    const id = await cucumbers("Pepino de dos tiendas", [1, 2]);
    // Both open on Saturday: 54 kg, 26 still to sell, and twice the demand.
    expect(await rowAt(id, "11:20")).toMatchObject({ stock: 54_000, stillToSell: 26_000 });
    await closes(2, [6]);
    // Shop 2 rests: its 27 kg do not count, so neither do the 13 it has to sell. The figures are shop 1's alone.
    expect(await rowAt(id, "11:20")).toMatchObject({ stock: 27_000, stillToSell: 13_000, needed: 12_932, crates: 3 });
  });

  it("expects of the shops together what the formula expects of today", async () => {
    // Monday 4 October: no sales before Friday the 1st. Shop 1 rests on Tuesday and Wednesday and did not sell on
    // them; shop 2 rests on Friday and did, so it was open; shop 3 rests today.
    const cases: Array<{ today: string; rests: Array<[number, number[]]> }> = [
      { today: TODAY, rests: [] },
      { today: TODAY, rests: [[2, [6]]] },
      { today: "2027-10-04", rests: [[1, [2, 3]], [2, [5]], [3, [1]]] },
    ];
    const client = supabaseOver(db());
    for (const { today, rests } of cases) {
      await db().query("update public.shops set closed_weekdays = null");
      for (const [shop, weekdays] of rests) await closes(shop, weekdays);
      const day = addDays(today, 1);
      const read = await readPurchase(client, day, new Date(`${today}T07:00:00${offset(today)}`));
      const open = openToday({ ...read, today });
      const together = new Map<string, number>();
      for (const shop of open.shops) {
        for (const [product, grams] of stillToSell(read.forecast.rows, open, { ...shop, soldToday: new Map() })) together.set(product, (together.get(product) ?? 0) + grams);
      }
      const formula = await loadForecastInputs(client, today);
      const expected = computeForecast(today, formula.rows, formula.events).products.filter((p) => p.expected_demand_grams > 0);
      expect(expected.length, today).toBeGreaterThan(4);
      // To the gram, but for the rounding of each shop.
      for (const p of expected) expect(Math.abs((together.get(p.product_id) ?? 0) - p.expected_demand_grams), `${p.product_name}, ${today}`).toBeLessThanOrEqual(2);
    }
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
