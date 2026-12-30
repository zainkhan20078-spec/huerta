import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import { loadPurchase } from "@/lib/purchase/data";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { productTerms } from "@/lib/purchase/words";
import { createProduct, createTestDb, ingest, invoicePayload, madridInstant, publish, recordSale, rows, setNow, setOpeningDays, setTills, submitEntry, unload, value } from "../sql/helpers";
import { supabaseOver } from "../support/pglite-supabase";

/** LMO.md M1 to M7 and O7, on its fixture T: invented figures, all shops rest on Sundays. */

let db: PGlite;
let n = 0;
beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("update public.shops set name = 'Tienda ' || id");
});
afterAll(() => db.close());
beforeEach(async () => {
  await clock("2026-10-10", "08:00");
  await db.exec("delete from public.purchase_order_lines; delete from public.purchase_orders; delete from public.shop_stock_restarts; delete from public.shop_closings; delete from public.till_events; delete from public.purchase_baselines; update public.products set is_active = false");
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, [1, 2, 3, 4, 5, 6], "2026-01-01");
  await setTills(db, [1, 2]);
  await setTills(db, [3], false);
});

const at = (day: string, time: string) => madridInstant(db, day, time);
const clock = async (day: string, time: string) => setNow(db, await at(day, time));
const product = (crate = 6000) => createProduct(db, { name: `Tomate ${(n += 1)}`, category: "Hortaliza", crateWeightGrams: crate });
async function deliver(id: string, shop: number, crates: number, grams: number, draft = false) {
  const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
  const today = (await rows<{ d: string }>(db, "select private.madrid_day(now())::text as d"))[0].d;
  const { lines } = await ingest(db, invoicePayload({ date: today, lines: [{ name, category: "Hortaliza", crates, grams, cost: 1, price: 2 }] }));
  await unload(db, lines[0].invoice_line_id, shop, crates);
  if (!draft) await publish(db, [{ invoice_line_id: lines[0].invoice_line_id, final_retail_price_per_kg: 2 }]);
}
async function count(shop: number, day: string, id: string, grams: number) {
  await clock(day, "20:45");
  const evening = await at(day, "20:45");
  await submitEntry(db, "counts", shop, day, { context: "closing", items: [{ id: crypto.randomUUID(), product_id: id, counted_at: evening, grams }] }, { at: evening });
  await submitEntry(db, "day_finish", shop, day, {});
}
const usual = (id: string, crates: number, weekday = 2) => value(db, "public.set_usual_order($1, $2::smallint, $3)", [id, weekday, crates]);

/** Fixture T without Shop 3's counts: shops 1 and 2 sell 10,000 g on five days and have 5,000 and 4,000 left; Shop 3 received 90,000 g. */
async function fixture(deliveries = true): Promise<string> {
  const id = await product();
  await clock("2026-12-10", "08:00");
  await deliver(id, 3, 1, 6000);
  for (const [i, day] of ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-28"].entries()) {
    await clock(day, "08:30");
    if (i === 0) {
      // As Shop 3, shops 1 and 2 received 90,000 g; what they sold before these five days leaves 5,000 and 4,000 g.
      // Every day since sells something, so that their stock is known.
      const other = await product();
      await clock("2026-12-17", "08:00");
      await deliver(id, 1, 15, 90_000);
      await deliver(id, 2, 15, 90_000);
      await clock("2026-12-17", "12:00");
      await recordSale(db, { shopId: 1, items: [{ product_id: id, grams_sold: 35_000, price_per_kg: 2 }] });
      await recordSale(db, { shopId: 2, items: [{ product_id: id, grams_sold: 36_000, price_per_kg: 2 }] });
      for (const between of ["2026-12-18", "2026-12-19", "2026-12-21"]) {
        await clock(between, "12:00");
        for (const shop of [1, 2]) await recordSale(db, { shopId: shop, items: [{ product_id: other, grams_sold: 100, price_per_kg: 2 }] });
      }
      await clock(day, "08:30");
    }
    await clock(day, "12:00");
    for (const shop of [1, 2]) await recordSale(db, { shopId: shop, items: [{ product_id: id, grams_sold: 10_000, price_per_kg: 2 }] });
  }
  if (deliveries) {
    for (const day of ["2026-12-17", "2026-12-22", "2026-12-26"]) {
      await clock(day, "08:00");
      await deliver(id, 3, 5, 30_000);
    }
  }
  await usual(id, 9);
  return id;
}
/** Shop 3 is counted on the 16th and on `last`. */
async function counted(id: string, first: number, last: { day: string; grams: number }) {
  await count(3, "2026-12-16", id, first);
  await count(3, last.day, id, last.grams);
}

const HOURS = [["2026-12-28", "21:50"], ["2026-12-29", "04:30"], ["2026-12-29", "05:10"], ["2026-12-29", "06:10"]] as const;
async function screen(day: string, time: string, market = "2026-12-29"): Promise<PurchaseView> {
  await clock(day, time);
  const overrides = [1, 2, 3].map((shop_id) => ({ key: "till", shop_id, enabled: shop_id !== 3 }));
  return loadPurchase(supabaseOver(db), market, new Date(await at(day, time)), Promise.resolve(overrides));
}
const rowOf = async (id: string, v: PurchaseView) => v.rows.find((r) => r.id === id) as PurchaseRow;
const sumOf = (v: PurchaseView, r: PurchaseRow) => productTerms(r, v).map((t) => `${t.sign} ${t.label}: ${t.value}`.replaceAll("\u00a0", " ").trim());

describe("advice from the counts", () => {
  it("M2: 123,000 g in 9 opening days; 4 crates at every hour, estimated, on its own basis", async () => {
    const id = await fixture();
    await counted(id, 36_000, { day: "2026-12-28", grams: 3000 });
    for (const [day, time] of HOURS) {
      const v = await screen(day, time);
      const r = await rowOf(id, v);
      expect([r.crates, r.needed, r.usualCrates, r.deltaCrates], `${day} ${time}`).toEqual([4, 19_479, 9, -5]);
      expect(r.doubt).toBe("Tienda 3, según lo contado en 9 días");
      expect(r.estimate).toMatchObject({ estimated: true, counts: [{ shopId: 3, grams: 123_000, days: 9, received: 90_000 }], usualShops: [] });
      expect(r.reason).not.toMatch(/vendido|ventas|vendiendo/i);
    }
    const v = await screen("2026-12-28", "21:50");
    expect(sumOf(v, await rowOf(id, v))).toEqual(expect.arrayContaining(["+ Sale en la Tienda 3: 13,667 kg", "= Sale al día: 33,667 kg", "− Queda en la Tienda 3: 3,000 kg"]));
    expect(Object.values(v.countIds ?? {}).flat().length).toBeGreaterThan(1);
  });

  it("M1: a count of the 26th, less what was expected on the 28th: 1 crate", async () => {
    const id = await fixture();
    await counted(id, 36_000, { day: "2026-12-26", grams: 27_000 });
    const r = await rowOf(id, await screen("2026-12-28", "21:50"));
    expect(r.estimate).toMatchObject({ counts: [{ grams: 99_000, days: 8 }], stock: [{ shopId: 3, grams: 27_000 - 10_519 }] });
    expect([r.needed, r.crates]).toEqual([4790, 1]);
  });

  it("M3: no counts, its usual part stands in: 5 crates", async () => {
    const id = await fixture();
    const r = await rowOf(id, await screen("2026-12-28", "21:50"));
    expect([r.needed, r.crates, r.usualPart, r.estimate?.estimated]).toEqual([27_700, 5, 18_000, true]);
  });

  it("M5: more left than there could be: said, and its usual part is used; nothing moved and nothing received says nothing", async () => {
    const id = await fixture(false);
    await count(3, "2026-12-16", id, 10_000);
    await clock("2026-12-22", "08:00");
    await deliver(id, 3, 6, 36_000);
    await count(3, "2026-12-28", id, 48_000);
    const r = await rowOf(id, await screen("2026-12-28", "21:50"));
    expect([r.doubt, r.doubtAmber]).toEqual(["Revisa las descargas de la Tienda 3", true]);
    expect([r.usualPart > 0, r.estimate?.counts]).toEqual([true, []]);
    const still = await fixture(false);
    await count(3, "2026-12-16", still, 10_000);
    await count(3, "2026-12-28", still, 10_000);
    const same = await rowOf(still, await screen("2026-12-28", "21:50"));
    expect([same.usualPart, same.estimate?.counts[0].grams, same.doubt]).toEqual([0, 0, "Tienda 3, según lo contado en 9 días"]);
  });

  it.each([
    [12_000, 8800, 2, "2026-12-14"],
    [30_000, 0, 0, "2026-12-14"],
  ])("M6: only Shop 3 opens on Thursday, %i g counted on Monday: %i g, %i crates, at every hour", async (left, needed, crates, last) => {
    for (const shop of [1, 2]) await setOpeningDays(db, shop, [1, 2, 3, 5, 6], "2026-01-01");
    const id = await product(5000);
    await count(3, "2026-12-04", id, 56_000 + left);
    await count(3, last, id, left);
    for (const [day, time] of [["2026-12-16", "11:00"], ["2026-12-16", "21:45"], ["2026-12-17", "04:30"], ["2026-12-17", "05:10"], ["2026-12-17", "06:10"]]) {
      const r = await rowOf(id, await screen(day, time, "2026-12-17"));
      expect([r.needed, r.crates], `${day} ${time}`).toEqual([needed, crates]);
      if (crates === 0) expect(r.reason).toBe("Hay de sobra");
    }
  });

  it.each([
    ["2026-12-12", true],
    ["2026-12-11", false],
  ])("M7: last counted on %s: by counts %s", async (last, byCounts) => {
    for (const shop of [1, 2]) await setOpeningDays(db, shop, [1, 2, 3, 5, 6], "2026-01-01");
    const id = await product(5000);
    await usual(id, 3, 4);
    await count(3, "2026-12-02", id, 56_000);
    await count(3, last, id, 1000);
    for (const [day, time] of [["2026-12-16", "11:00"], ["2026-12-17", "04:30"], ["2026-12-17", "06:10"]]) {
      const r = await rowOf(id, await screen(day, time, "2026-12-17"));
      expect((r.estimate?.counts.length ?? 0) > 0, `${day} ${time}`).toBe(byCounts);
    }
  });

  it("O7: all tills off and no sale anywhere, a product only Shop 1 receives and counts: a number, and the message says by what", async () => {
    await setTills(db, [1, 2], false);
    const id = await product();
    await clock("2027-02-08", "08:00");
    await deliver(id, 1, 10, 60_000);
    await count(1, "2027-02-10", id, 50_000);
    await count(1, "2027-02-22", id, 1000);
    await clock("2027-02-22", "21:50");
    const v = await loadPurchase(supabaseOver(db), "2027-02-23", new Date(await at("2027-02-22", "21:50")), Promise.resolve([1, 2, 3].map((shop_id) => ({ key: "till", shop_id, enabled: false }))));
    const r = await rowOf(id, v);
    expect(r.crates).toBeGreaterThan(0);
    expect(r.source).toBe("counts");
    await clock("2027-02-23", "04:30");
    const now = new Date(await at("2027-02-23", "04:30"));
    const computed = await createMorningForecastJob(() => supabaseOver(db), () => now).compute("2027-02-23");
    const text = typeof computed.message.text === "function" ? computed.message.text("plain", "es") : computed.message.text;
    expect(text).toContain("Sin ventas por producto: 1 producto va por recuentos");
    expect(text).toMatch(new RegExp(`${r.crates} cajas? de ${r.name} \\(por recuentos\\)`));
    expect(text).not.toContain("cubre la demanda");
  });

  it("'Nada' with nothing since says 'Se acabó'; with crates waiting for their price it does not", async () => {
    const id = await fixture();
    await setTills(db, [1, 2], false);
    await clock("2026-12-28", "20:00");
    await count(3, "2026-12-28", id, 0);
    const v = await screen("2026-12-28", "21:50");
    expect((await rowOf(id, v)).doubt).toMatch(/^Se acabó/);
    await clock("2026-12-28", "21:55");
    await deliver(id, 3, 1, 6000, true);
    expect((await rowOf(id, await screen("2026-12-28", "22:00"))).doubt ?? "").not.toMatch(/Se acabó/);
  });
});

describe("counts that cannot be right, at the top of Compra and at 04:30", () => {
  it("names them with three decimals and every id to take back, also while 'Qué queda' is off: they still shape the order", async () => {
    await setTills(db, [1, 2, 3]);
    await clock("2026-10-10", "08:00");
    const id = await product();
    await clock("2027-03-08", "08:00");
    await deliver(id, 2, 10, 60_000);
    await clock("2027-03-08", "12:00");
    await recordSale(db, { shopId: 2, items: [{ product_id: id, grams_sold: 20_000, price_per_kg: 2 }] });
    await count(2, "2027-03-08", id, 0);
    const [{ name }] = await rows<{ name: string }>(db, "select name from public.products where id = $1", [id]);
    await clock("2027-03-09", "04:30");
    const now = new Date(await at("2027-03-09", "04:30"));
    const read = (on: boolean) => loadPurchase(supabaseOver(db), "2027-03-09", now, Promise.resolve([1, 2, 3].flatMap((shop_id) => [{ key: "till", shop_id, enabled: true }, { key: "shelf_count", shop_id, enabled: on }])));
    const view = await read(true);
    expect(view.oddCounts).toEqual([{ shop: "Tienda 2", product: name, productId: id, day: "2027-03-08", words: "han contado 0,000 kg y debía haber 40,000 kg.", ids: [expect.any(String)] }]);
    expect((await read(false)).oddCounts).toEqual(view.oddCounts);
    // The next afternoon, buying for the day after: nobody has closed yet, so last night's still stands.
    await clock("2027-03-09", "13:00");
    const later = await loadPurchase(supabaseOver(db), "2027-03-10", new Date(await at("2027-03-09", "13:00")), Promise.resolve([]));
    expect(later.oddCounts).toHaveLength(1);
    await clock("2027-03-09", "04:30");
    const computed = await createMorningForecastJob(() => supabaseOver(db), () => now).compute("2027-03-09");
    const text = typeof computed.message.text === "function" ? computed.message.text("plain", "es") : computed.message.text;
    expect(text.replaceAll("\u00a0", " ")).toContain(`Para mirar\n• Tienda 2, ${name}, el lunes 8: han contado 0,000 kg y debía haber 40,000 kg.`);
    expect(computed.silent).toBeFalsy();
    await value(db, "public.void_stock_counts($1::uuid[])", [view.oddCounts![0].ids]);
    expect((await read(true)).oddCounts).toBeUndefined();
  });
});
