import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadDashboard, loadTransfers } from "@/lib/admin/dashboard-data";
import type { Session } from "@/lib/auth/session";
import { loadDayClose } from "@/lib/day-close/data";
import { readAdvice } from "@/lib/forecast/data";
import { loadPosInventory } from "@/lib/pos/queries";
import { loadPurchase } from "@/lib/purchase/data";
import { loadNightlyInputs } from "@/lib/reports/nightly-data";
import { buildNightlyReport } from "@/lib/reports/nightly-report";
import { ProductDaysSchema, ShopDaysSchema } from "@/lib/shop-day";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, publish, recordSale, rows, setNow, setOpeningDays, setTills, submitEntry, unload, value } from "./helpers";

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<object>()), getServiceClient: () => h.client }));

/**
 * Migrations 20261230800000 and 20261230900000: the day close with counts, waste on its own day, and one packaged
 * product in every place that adds up grams. Shops 1 and 2 sell at the till. Monday 28 December.
 */
const DAY = "2026-12-28";
const NEXT = "2026-12-29";
let db: PGlite;
let banana: string;
const at = (d: string, time: string) => madridInstant(db, d, time);
const clock = async (d: string, time: string) => setNow(db, await at(d, time));

// A database for each test: the app's own reads end any transaction around them.
beforeEach(async () => {
  db = await createTestDb({ clock: true });
  h.client = supabaseOver(db);
  await db.exec("delete from public.calendar_events");
  await clock("2026-12-20", "08:00");
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, "2026-12-01");
  banana = await createProduct(db, { name: "Plátano", crateWeightGrams: 18_000 });
  const filler = await createProduct(db, { name: "Relleno" });
  for (let d = "2026-12-20"; d < DAY; d = addDays(d, 1)) {
    await clock(d, "10:00");
    for (const shop of [1, 2]) await recordSale(db, { shopId: shop, items: [{ product_id: filler, grams_sold: 1, price_per_kg: 1 }] });
  }
  await clock("2026-12-27", "11:00");
  await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) values (1, $1, 20400, 'unloading', gen_random_uuid())", [banana]);
});
afterEach(() => db.close());

interface Moved { shop_id: number; product_id: string; in_grams: number; out_grams: number; in_units: number | null; out_units: number | null }
interface Row { shop_id: number; product_id: string; opening_grams: number; sold_grams: number; waste_grams: number; count_grams: number; closing_grams: number; units: Record<string, number> | null }
const close = async (d: string) => value<{ stock: Row[]; transfer_records: Moved[]; days: unknown; products_sold: unknown; other_movements: unknown[]; other_price_differences: unknown[]; costed: unknown[] }>(db, "public.day_close($1::date)", [d]);
const row = async (d: string, product = banana, shop = 1) => (await close(d)).stock.find((r) => r.shop_id === shop && r.product_id === product);
const count = async (day: string, grams: number, quarters: number) =>
  submitEntry(db, "counts", 1, day, { context: "closing", items: [{ id: crypto.randomUUID(), product_id: banana, counted_at: new Date(await value<string>(db, "now()::text")).toISOString(), grams, quarters }] });

describe("a count in the day close", () => {
  it("is a term of its own: 20,4 there, 9 sold, 2,4 less than recorded, 9 left", async () => {
    await clock(DAY, "12:00");
    await recordSale(db, { shopId: 1, items: [{ product_id: banana, grams_sold: 9_000, price_per_kg: 2 }] });
    await clock(DAY, "20:47");
    await count(DAY, 9_000, 2);
    expect(await row(DAY)).toMatchObject({ opening_grams: 20_400, sold_grams: 9_000, waste_grams: 0, count_grams: -2_400, closing_grams: 9_000, units: null });
    const answer = await close(DAY);
    expect(ShopDaysSchema.parse(answer.days).find((d) => d.shop_id === 1)).toMatchObject({ state: "detail", revenue: 18 });
    expect(ProductDaysSchema.parse(answer.products_sold)).toMatchObject([{ product_id: banana, shop_id: 1, grams_sold: 9_000, units_sold: null, revenue: 18 }]);
    // The released screen still adds it up, among the other movements.
    expect(answer.other_movements).toEqual([{ shop_id: 1, product_id: banana, kind: "count", grams: -2_400 }]);
    expect(answer.costed.length).toBeGreaterThan(0);
    const view = await loadDayClose(supabaseOver(db), DAY, { now: new Date(await at(DAY, "21:00")), openDay: true });
    expect(view.products.find((p) => p.id === banana)!.shops[0]).toMatchObject({ opening: 20_400, sold: 9_000, closing: 9_000, difference: 0 });
  });

  it("made after midnight still belongs to the evening before", async () => {
    await clock(DAY, "12:00");
    await recordSale(db, { shopId: 1, items: [{ product_id: banana, grams_sold: 9_000, price_per_kg: 2 }] });
    await clock(NEXT, "00:30");
    await count(DAY, 9_000, 2);
    await clock(NEXT, "09:00");
    expect(await row(DAY)).toMatchObject({ count_grams: -2_400, closing_grams: 9_000 });
    expect(await row(NEXT)).toMatchObject({ opening_grams: 9_000, count_grams: 0, closing_grams: 9_000 });
    expect([(await close(DAY)).other_movements.length, (await close(NEXT)).other_movements.length]).toEqual([1, 0]);
  });
});

it("waste is of the day it happened, and what was taken back is of no day", async () => {
  const waste = async (d: string) => rows<{ grams: number }>(db, "select grams::int as grams from public.daily_spoilage($1::date)", [d]);
  await clock(DAY, "13:00");
  const { event_id } = await submitEntry(db, "waste", 1, DAY, { product_id: banana, grams: 3_000, entry: "typed" });
  await clock(NEXT, "08:00");
  await submitEntry(db, "waste", 1, DAY, { product_id: banana, grams: 500, entry: "scale" }, { at: await at(DAY, "19:00") }); // sent the next morning
  expect([await waste(DAY), await waste(NEXT)]).toEqual([[{ grams: 3_500 }], []]);
  expect([(await row(DAY))!.waste_grams, (await row(NEXT))!.waste_grams]).toEqual([3_500, 0]);
  await db.query("select public.void_spoilage($1)", [event_id]);
  expect([await waste(DAY), await waste(NEXT), (await row(DAY))!.waste_grams, (await row(NEXT))!.opening_grams]).toEqual([[{ grams: 500 }], [], 500, 19_900]);
});

it("one cola delivered, sold, binned and moved, and one in a draft: reports in kilos keep it apart, and say it in units where they can", async () => {
  await clock(DAY, "09:00");
  const lines = { supplier_name: "Bebidas Demo", invoice_number: "1", lines: [{ normalized_product_name: "Cola 2 L", category_bracket: "Envasados", crates_bought: 3, units_per_case: 12, line_amount: 36, iva_percent: 21 }] };
  const [{ invoice_line_id, product_id: cola }] = (await value<{ lines: { invoice_line_id: string; product_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify(lines)])).lines;
  await unload(db, invoice_line_id, 1, 3);
  expect((await publish(db, [{ invoice_line_id, final_unit_price: 1.7 } as never])).skipped).toEqual([]);
  await value(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify({ ...lines, invoice_number: "2" })]);
  await clock(DAY, "12:00");
  await recordSale(db, { shopId: 1, items: [{ product_id: cola, units_sold: 2, unit_price: 1.7 }, { product_id: banana, grams_sold: 1_000, price_per_kg: 2 }] });
  await submitEntry(db, "waste", 1, DAY, { product_id: cola, units: 1, entry: "units" });
  const asked = await value<{ transfer: { id: string } }>(db, "public.request_stock_transfer(1::smallint, 2::smallint, $1, 1)", [cola]);
  await db.query("select public.approve_stock_transfer($1::uuid)", [asked.transfer.id]);
  await value(db, "public.request_stock_transfer(1::smallint, 2::smallint, $1, 1)", [cola]); // and one that waits
  await clock(DAY, "21:30");
  const now = new Date(await at(DAY, "21:30"));
  const client = supabaseOver(db);

  expect((await row(DAY, cola))!.units).toEqual({ opening: 0, received: 36, transfer_in: 0, transfer_out: 12, sold: 2, waste: 1, count: 0, closing: 21 });
  expect((await row(DAY, cola, 2))!.units).toMatchObject({ transfer_in: 12, closing: 12 });
  expect((await close(DAY)).transfer_records.sort((a, b) => a.shop_id - b.shop_id)).toEqual([
    { shop_id: 1, product_id: cola, in_grams: 0, out_grams: 0, in_units: 0, out_units: 12 },
    { shop_id: 2, product_id: cola, in_grams: 0, out_grams: 0, in_units: 12, out_units: 0 },
  ]);
  expect(ProductDaysSchema.parse((await close(DAY)).products_sold).find((p) => p.product_id === cola)).toMatchObject({ units_sold: 2, grams_sold: null, revenue: 3.4 });

  const report = buildNightlyReport(await loadNightlyInputs(client, DAY));
  expect(report.products.map((p) => [p.product_name, p.total_units])).toEqual([["Cola 2 L", 2], ["Plátano", undefined]]);
  // Cierre adds up the kilos apart from the units; the money is one.
  expect((await loadDayClose(client, DAY, { now, openDay: true })).summary.shops[0].revenueCents).toBe(540);
  expect(ShopDaysSchema.parse((await close(DAY)).days).find((d) => d.shop_id === 1)).toMatchObject({ state: "detail", revenue: 5.4 });
  expect((await loadDashboard(now)).days[0].shops[0].revenue).toBe(5.4);
  // The waiting request shows, in units.
  expect((await loadTransfers(now)).transfers).toHaveLength(1);
  // A till page opened before goods by unit existed could read neither the product nor its transfers.
  expect(JSON.stringify(await loadPosInventory(client, { role: "owner" } as Session, now))).not.toContain(cola);
  const advice = await readAdvice(client, NEXT, now);
  expect(JSON.stringify([advice.products, advice.history])).not.toContain(cola);
  expect(JSON.stringify(await loadPurchase(client, NEXT, now))).not.toContain(cola);
});
