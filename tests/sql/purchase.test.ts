import { beforeAll, describe, expect, it } from "vitest";
import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import type { ForecastResult } from "@/lib/forecast/advisor";
import { loadPurchase } from "@/lib/purchase/data";
import { sortPurchase } from "@/lib/purchase/view";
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
  // Each line of the message is that product's figure on screen, in the same order.
  const lines = [...text.matchAll(/^• Compra (\d+) cajas? de (.+?)(?: en vez de \d+)?(?: — .*)?$/gm)].map((m) => ({ name: m[2], crates: Number(m[1]) }));
  expect(lines).toEqual(forecast.alerts.map((p) => ({ name: p.product_name, crates: p.recommended_crates })));
  const byChange = sortPurchase(screen.rows, "change").map((r) => r.name);
  expect(byChange.filter((n) => lines.some((l) => l.name === n))).toEqual(lines.map((l) => l.name));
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
