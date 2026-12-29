import type { PGlite } from "@electric-sql/pglite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrintSheet } from "@/components/admin/purchase/PrintSheet";
import { FEATURES } from "@/lib/features/registry";
import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import { purchaseCsv } from "@/lib/purchase/csv";
import { loadOrdering } from "@/lib/purchase/data";
import { applyOrder, keepLines } from "@/lib/purchase/order";
import type { PurchaseView } from "@/lib/purchase/types";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, ingest, invoicePayload, madridInstant, publish, recordSale, setNow, setTills, unload, value } from "./helpers";

/** The same number at 21:50, at 04:30 and at 05:10: on the screen, on paper, in the CSV and in the message, over random data. */

let db: PGlite;
const ON: Array<{ pending?: boolean }> = [FEATURES.buy_order, FEATURES.buy_budget] as never;
const was = ON.map((f) => f.pending);
beforeAll(async () => {
  for (const feature of ON) delete feature.pending;
  db = await createTestDb({ clock: true });
  await setTills(db, [1, 2, 3]);
});
afterAll(async () => {
  ON.forEach((feature, i) => (feature.pending = was[i]));
  await db.close();
});

function dice(seed: number) {
  return (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

const DAY = "2026-12-29";
const moment = async (day: string, time: string) => new Date(await madridInstant(db, day, time));
const clock = async (day: string, time: string) => {
  const now = await moment(day, time);
  await setNow(db, now.toISOString());
  return now;
};

async function screen(now: Date): Promise<PurchaseView> {
  const client = supabaseOver(db);
  const { view, data, switches } = await loadOrdering(client, DAY, now, Promise.resolve([{ key: "till", shop_id: 1, enabled: true }, { key: "till", shop_id: 2, enabled: true }, { key: "till", shop_id: 3, enabled: true }]));
  return applyOrder(view, data!, switches);
}
async function message(now: Date): Promise<string> {
  const computed = await createMorningForecastJob(() => supabaseOver(db), () => now).compute(DAY);
  const text = computed.message.text;
  return typeof text === "function" ? text("plain", "es") : text;
}

const sorted = (pairs: Array<[string, number]>) => pairs.sort((a, b) => a[0].localeCompare(b[0]));
const toBuy = (view: PurchaseView) => sorted(view.rows.filter((r) => r.crates > 0).map((r) => [r.name, r.crates]));
const onPaper = (view: PurchaseView) =>
  sorted([...renderToStaticMarkup(createElement(PrintSheet, { view, rows: view.rows, demo: false })).matchAll(/text-base leading-4">(\d+)<\/span><span>([^<]+)/g)].map((m) => [m[2], Number(m[1])]));
const inCsv = (view: PurchaseView) =>
  sorted(
    purchaseCsv(view.rows, { view })
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.split(";").map((c) => c.replace(/^"|"$/g, "")))
      .filter((c) => Number(c[3]) > 0)
      .map((c) => [c[0], Number(c[3])]),
  );
const inMessage = (text: string) => sorted([...text.matchAll(/^• (?:Compra )?(\d+) cajas? de (.+?)(?: en vez de \d+)?(?: \(.*\))?(?: — .*)?$/gm)].map((m) => [m[2], Number(m[1])]));

describe("one number everywhere", () => {
  it.each([1, 2, 3, 4, 5, 6])("world %i", async (seed) => {
    const d = dice(seed);
    await clock("2026-12-01", "08:00");
    await db.exec("delete from public.purchase_order_lines; delete from public.purchase_orders; update public.products set is_active = false");
    const products: Array<{ id: string; name: string }> = [];
    for (let i = 0; i < 7; i += 1) {
      const name = `Mundo ${seed} producto ${i}`;
      const category = ["Fruta", "Verdura", "Hortaliza"][d(3)];
      products.push({ id: await createProduct(db, { name, category, crateWeightGrams: [5000, 6000, 10_000][d(3)] }), name });
    }
    // Some were bought and have a price, some have only a usual order, some nothing.
    for (const [i, p] of products.entries()) {
      if (i < 4) {
        await clock("2026-12-15", "08:00");
        const { lines } = await ingest(db, invoicePayload({ date: "2026-12-15", lines: [{ name: p.name, category: "Fruta", crates: 6, grams: 36_000, cost: (50 + d(300)) / 100, price: 4 }] }));
        for (const shop of [1, 2, 3]) await unload(db, lines[0].invoice_line_id, shop, 2);
        await publish(db, [{ invoice_line_id: lines[0].invoice_line_id, final_retail_price_per_kg: 4 }]);
      }
      if (d(3) > 0) await value(db, "public.set_usual_order($1, 2::smallint, $2)", [p.id, d(12)]);
    }
    for (const day of ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-28"]) {
      await clock(day, "12:00");
      for (const shop of [1, 2, 3]) {
        const items = products.slice(0, 5).flatMap((p) => (d(3) > 0 ? [{ product_id: p.id, grams_sold: 1 + d(9000), price_per_kg: 2 }] : []));
        if (items.length > 0) await recordSale(db, { shopId: shop, items });
      }
    }

    const evening = await clock("2026-12-28", "21:50");
    const before = await screen(evening);
    // With nothing written the message is the calculation's, and every line of it is the screen's figure.
    const unwritten = await message(await clock(DAY, "04:30"));
    for (const [name, crates] of inMessage(unwritten)) expect(before.rows.find((r) => r.name === name)?.crates, `${name}\n${unwritten}`).toBe(crates);

    await clock("2026-12-28", "21:52");
    const at = evening.toISOString();
    const lines = before.rows.flatMap((r) => (r.name.startsWith(`Mundo ${seed} `) && d(2) === 0 ? [{ product_id: r.id, crates: d(15), calculated: r.own!.calculated, written_at: at }] : []));
    if (d(3) === 0) lines.push(...keepLines(before.rows, () => at).filter((k) => !lines.some((l) => l.product_id === k.product_id)).map((k) => ({ ...k, crates: k.crates! })));
    if (lines.length === 0) lines.push({ product_id: products[6].id, crates: 2, calculated: null, written_at: at });
    await value(db, "public.save_purchase_order($1, $2::jsonb)", [DAY, JSON.stringify({ lines, budget: 100 + d(900) })]);

    const views: PurchaseView[] = [];
    for (const [day, time] of [["2026-12-28", "21:53"], [DAY, "04:30"], [DAY, "05:10"]]) views.push(await screen(await clock(day, time)));
    const expected = toBuy(views[0]);
    for (const view of views) {
      expect(toBuy(view)).toEqual(expected);
      expect(onPaper(view)).toEqual(expected);
      expect(inCsv(view)).toEqual(expected);
      expect(view.order!.total).toEqual(views[0].order!.total);
    }
    // What he wrote is what stands, whatever was calculated.
    for (const l of lines) expect(views[2].rows.find((r) => r.id === l.product_id)?.crates).toBe(l.crates);
    const text = await message(await clock(DAY, "04:30"));
    expect(inMessage(text), text).toEqual(expected);
    const total = views[1].order!.total;
    expect(text).toContain(`${total.crates} caja`);
    if (total.priced > 0) expect(text).toContain((total.cents / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, useGrouping: true }));
  }, 60_000);
});

describe("O17: nothing to tell", () => {
  it("sends nothing and says no 0", async () => {
    await db.exec("delete from public.purchase_order_lines; delete from public.purchase_orders; update public.products set is_active = false");
    const now = await clock("2027-02-10", "04:30");
    const computed = await createMorningForecastJob(() => supabaseOver(db), () => now).compute("2027-02-10");
    expect(computed.silent).toBe(true);
  });
});
