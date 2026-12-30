import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dayMeasures, type DashboardSales } from "@/lib/admin/dashboard";
import { loadDashboard } from "@/lib/admin/dashboard-data";
import { loadDayClose } from "@/lib/day-close/data";
import { dayShopTable } from "@/lib/day-close/shop-table";
import { lineTotal } from "@/lib/money";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createTestDb, rows } from "./helpers";

/**
 * "Margen, %" is one figure: Resumen and Cierre print the same one for every shop and for the
 * shops together, worked out from unrounded grams × (price − cost) over the lines with a cost,
 * and rounded once.
 */

const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => holder.client }));

const LAST = "2027-03-31";
const DAYS = 40;
const PRODUCTS = 6;

let db: PGlite;

/** Deterministic pseudo-random integers in [0, n). */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * n);
  };
}

beforeAll(async () => {
  db = await createTestDb();
  holder.client = supabaseOver(db);
  const roll = dice(7);
  const prices = [0.99, 1.79, 2.39, 3.49, 4.95];
  const costs = [null, 0.63, 0.87, 1.12, 1.49, 2.03];
  const products: string[] = [];
  for (let i = 0; i < PRODUCTS; i += 1) {
    const [p] = await rows<{ id: string }>(db, "insert into public.products (name, current_retail_price_per_kg, is_active) values ($1, 2.00, true) returning id", [`P${i}`]);
    products.push(p.id);
  }
  for (let d = 0; d < DAYS; d += 1) {
    const day = addDays(LAST, -d);
    for (const shop of [1, 2, 3]) {
      for (let t = 0; t < 1 + roll(3); t += 1) {
        const sale = randomUUID();
        const lines = Array.from({ length: 1 + roll(3) }, () => ({
          product: products[roll(PRODUCTS)],
          grams: 50 + roll(1_500),
          price: prices[roll(prices.length)],
          cost: costs[roll(costs.length)],
        }));
        const total = lines.reduce((acc, l) => acc + lineTotal(l.grams, l.price) * 100, 0) / 100;
        await db.query("insert into public.sales (id, shop_id, total_amount, payment_method, created_at, received_at) values ($1, $2, $3, 'cash', $4, $4)", [sale, shop, total.toFixed(2), `${day}T11:00:00Z`]);
        for (const l of lines) {
          await db.query(
            "insert into public.sale_items (sale_id, product_id, grams_sold, price_per_kg_snapshot, cost_per_kg_snapshot, line_total) values ($1, $2, $3, $4, $5, $6)",
            [sale, l.product, l.grams, l.price, l.cost, lineTotal(l.grams, l.price)],
          );
        }
      }
    }
  }
}, 120_000);

afterAll(async () => {
  await db?.close();
});

/** The exact answer, rounded once by SQL's numeric arithmetic. */
async function oracle(day: string, shop: number | null): Promise<string> {
  const [row] = await rows<{ pct: number | null }>(
    db,
    `select round(100 * sum((si.price_per_kg_snapshot - si.cost_per_kg_snapshot) * si.grams_sold / 1000)
                  / sum(si.line_total) filter (where si.cost_per_kg_snapshot is not null))::int as pct
       from public.sales s join public.sale_items si on si.sale_id = s.id
      where (s.created_at at time zone 'Europe/Madrid')::date = $1 and ($2::int is null or s.shop_id = $2)`,
    [day, shop],
  );
  // As the screens print it: a real minus.
  return row.pct === null ? "s/d" : row.pct === 0 ? "–" : String(row.pct).replace("-", "−");
}

describe("margin %", () => {
  it("reads the same in Resumen and Cierre, for every shop and in total, over many days", { timeout: 300_000 }, async () => {
    const differences: string[] = [];
    let compared = 0;
    for (let start = 0; start < DAYS; start += 8) {
      const now = new Date(`${addDays(LAST, -start)}T20:00:00Z`);
      const dashboard = await loadDashboard(now);
      const sales: DashboardSales = { today: dashboard.today, asOf: dashboard.asOf, shops: dashboard.shops, days: dashboard.days, typesTotals: dashboard.typesTotals };
      for (const day of dashboard.days) {
        const resumen = dayMeasures(sales, day).find((m) => m.label === "Margen sobre venta, %");
        const view = await loadDayClose(supabaseOver(db), day.day, { openDay: day.day === dashboard.today });
        const cierre = dayShopTable(view)
          .find((g) => g.head === "Euros")
          ?.rows.find((r) => r.label.startsWith("Margen,\u00a0%"));
        const shown = { resumen: [...(resumen?.cells ?? []), resumen?.total], cierre: [...(cierre?.cells ?? []), cierre?.total] };
        const exact = [await oracle(day.day, 1), await oracle(day.day, 2), await oracle(day.day, 3), await oracle(day.day, null)];
        compared += 4;
        if (JSON.stringify(shown.resumen) !== JSON.stringify(exact) || JSON.stringify(shown.cierre) !== JSON.stringify(exact)) {
          differences.push(`${day.day} exact ${exact.join("/")} resumen ${shown.resumen.join("/")} cierre ${shown.cierre.join("/")}`);
        }
      }
    }
    expect(compared).toBeGreaterThanOrEqual(4 * DAYS);
    expect(differences).toEqual([]);
  });
});
