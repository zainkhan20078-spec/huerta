import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildDashboardDays, dayMeasures, daySum, type DashboardSales } from "@/lib/admin/dashboard";
import { hiddenReason, hiddenShortage, historyLines } from "@/lib/closing/drawer-history";
import { CashDaysSchema } from "@/lib/closing/types";
import { dayCloseCsv } from "@/lib/day-close/csv";
import { loadDayClose } from "@/lib/day-close/data";
import { typedFigureItems } from "@/lib/day-close/hidden-short";
import { dayShopTable } from "@/lib/day-close/shop-table";
import type { DayCloseView } from "@/lib/day-close/types";
import { NO_FILTER } from "@/lib/day-close/view";
import { dayVerdict, togetherSentence } from "@/lib/day-close/words";
import { loadFeatureOverrides } from "@/lib/features/server";
import { purchaseCsv } from "@/lib/purchase/csv";
import { loadOrdering, loadPurchase } from "@/lib/purchase/data";
import { applyOrder } from "@/lib/purchase/order";
import { loadNight } from "@/lib/reports/night-data";
import { composeNight } from "@/lib/reports/nightly-job";
import type { NightlyReport } from "@/lib/reports/nightly-report";
import { ShopDaysSchema } from "@/lib/shop-day";
import { loadShops } from "@/lib/supabase/shops";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, recordSale, setNow, setOpeningDays, setTills, submitEntry, unload, value, type Db } from "./helpers";

/**
 * One day, one answer. Takings, tickets, margin, kilos, units, waste and the drawer, as Resumen, Cierre, its CSV files, the night
 * message and Compra say them, against each other and against sums made here by hand. What nobody can know is said so by all.
 */

const DAY = "2026-12-29";
const SHOPS = [1, 2, 3] as const;
let db: PGlite;
/** Without this a loader that asks for a transaction of its own would end the one each test is in. */
let inside: Db;
let apple: string;
let cola: string;
let bare: string;
const at = async (time: string, d = DAY) => new Date(await madridInstant(db, d, time));
const clock = async (time: string, d = DAY) => setNow(db, (await at(time, d)).toISOString());
const now = async () => new Date(await value<string>(db, "now()::text"));
const plain = (text: string) => text.replace(/\u00a0/g, " ");
/** A request is a transaction: what is put off to its end happens here. */
const end = () => db.exec("set constraints all immediate; set constraints all deferred");

let invoice = 0;
async function deliver(line: object, publish: object, crates: number, shops: readonly number[] = SHOPS): Promise<string> {
  const payload = { supplier_name: "Proveedor", invoice_number: `F${(invoice += 1)}`, lines: [{ crates_bought: crates * shops.length, ...line }] };
  const [made] = (await value<{ lines: { invoice_line_id: string; product_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify(payload)])).lines;
  for (const shop of shops) await unload(db, made.invoice_line_id, shop, crates);
  const done = await value<{ skipped: unknown[] }>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify([{ invoice_line_id: made.invoice_line_id, markup_percent: 35, is_promo: false, ...publish }])]);
  expect(done.skipped).toEqual([]);
  return made.product_id;
}
const packaged = (name: string, crates: number, more: object = {}, shops?: readonly number[]) =>
  deliver({ normalized_product_name: name, category_bracket: "Envasados", line_amount: crates * (shops ?? SHOPS).length * 12, units_per_case: 12, iva_percent: 21 }, { final_unit_price: 1.5, ...more }, crates, shops);

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  inside = { query: db.query.bind(db), exec: db.exec.bind(db) } as unknown as Db;
  await db.exec("delete from public.calendar_events");
  await clock("08:00", addDays(DAY, -40));
  await setTills(db, [1, 2]);
  for (const shop of SHOPS) await setOpeningDays(db, shop, EVERY_DAY, addDays(DAY, -60));
  await db.query("insert into public.feature_settings (key, shop_id, enabled, updated_by) select k, null, true, 'x' from unnest(array['close_shop', 'cash_count', 'packaged_goods']) k");
  await clock("08:00");
  apple = await deliver({ normalized_product_name: "Manzana", category_bracket: "Fruta", total_weight_grams: 600_000, cost_per_kg: 1, final_retail_price_per_kg: 2 }, { final_retail_price_per_kg: 2 }, 20);
  cola = await packaged("Cola", 10, { offer_units: 2, offer_price: 2.8, min_units: 1_000 });
  // Nobody knows what this one cost.
  bare = await createProduct(db, { name: "Pera" });
  await clock("09:00", addDays(DAY, -1));
  await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type) select s, $1, 90000, 'unloading' from generate_series(1, 3) s", [bare]);
  await clock("11:00");
});
afterAll(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

// -- what happens in a shop ---------------------------------------------------------------------------------------------------------

const kilos = (shopId: number, product_id: string, grams_sold: number, payment = "cash") => recordSale(db, { shopId, payment, items: [{ product_id, grams_sold, price_per_kg: 2 }] });
const units = (shopId: number, n: number) => recordSale(db, { shopId, items: [{ product_id: cola, units_sold: n, unit_price: 1.5, offer_units: 2, offer_price: 2.8 }] });
const answers = { mixed: "different_sales", skipped_day: "only_today" };
const total = (shop: number, printed_total: number, products?: object) =>
  submitEntry(db, "scale_sales", shop, DAY, { day_from: DAY, answers, scales: [{ scale_no: 1, printed_total, was_reset: true, ...(products && { products }) }] }, { actor: "owner" });
/** Apples at 2 €/kg and colas, and money the paper has no product for. */
const lines = (shop: number, grams: number, n: number, noProduct = 0) => {
  const money = (cents: number) => cents / 100;
  const [a, c] = [Math.round(grams / 5), n * 140];
  const rows = [...(grams > 0 ? [{ product_id: apple, code: "1", grams, amount: money(a) }] : []), ...(n > 0 ? [{ product_id: cola, code: "2", units: n, amount: money(c) }] : [])];
  return total(shop, money(a + c + noProduct), { articles: rows.length, amount: money(a + c), grams, ...(noProduct > 0 && { no_product: money(noProduct) }), rows });
};
const waste = (shop: number, what: { grams: number } | { units: number }) => submitEntry(db, "waste", shop, DAY, "grams" in what ? { product_id: apple, grams: what.grams, entry: "typed" } : { product_id: cola, units: what.units, entry: "units" });

// -- what each place says of it --------------------------------------------------------------------------------------------------------

/** Cents, grams and units. null: nobody knows. */
interface Truth {
  revenue: number | null;
  tickets: number | null;
  grams: number | null;
  units: number | null;
  wasteGrams?: number;
  wasteUnits?: number;
  /** Its till is on, the day runs, and nothing was sold so far: 0 by day, and in the evening's message nobody knows it. */
  notYet?: true;
}
const NOTHING: Truth = { revenue: null, tickets: null, grams: null, units: null };

const number = (text: string) => Math.round(Number(text.replace(/[^\d,−-]/g, "").replace("−", "-").replace(",", ".")) * 100);
/** "s/d" and the words that stand for it: null. "–": 0. */
const read = (cell: string) => (/^(s\/d|total al cerrar|con el \d+)$/.test(cell) ? null : cell === "–" ? 0 : number(cell));

async function night(): Promise<{ text: string; report: NightlyReport; head: Awaited<ReturnType<typeof loadNight>> }> {
  const client = supabaseOver(inside);
  const switches = await loadFeatureOverrides(client);
  const head = await loadNight(client, DAY, switches);
  const made = await composeNight(client, head, switches);
  const { text } = made.message!;
  return { text: plain(typeof text === "string" ? text : text("plain", "es")), report: (made.payload as { report: NightlyReport }).report, head };
}
const cierre = async () => loadDayClose(supabaseOver(inside), DAY, { now: await now(), openDay: true });

async function resumen(): Promise<DashboardSales> {
  const days = ShopDaysSchema.parse(await value(db, "public.shop_day_sales($1::date - 7, $1::date)", [DAY]));
  const shops = await loadShops(supabaseOver(inside));
  return { today: DAY, asOf: (await now()).toISOString(), shops, days: buildDashboardDays({ today: DAY, shops, days, closures: new Map(), closingDays: [] }), typesTotals: [3] };
}

/** One money column of a CSV file, by shop, from its TOTAL. */
function csvTotals(view: DayCloseView, rows: DayCloseView["products"], column: string): Array<number | null> {
  const { head, last } = csvEnds(view, rows);
  return view.shops.map((s) => csvNumber(last[head.indexOf(`${s.name} · ${column}`)]));
}
const csvNumber = (cell: string) => (cell === "" ? null : Math.round(Number(cell.replace(/\./g, "").replace(",", ".")) * 1000));

/** The takings of the shops together in the file, and which shops its head says are in them. */
function csvTogether(view: DayCloseView, rows: DayCloseView["products"]): { shops: number[]; cents: number } {
  const { head, last } = csvEnds(view, rows);
  const at = head.findIndex((name) => /^Total.* · Ventas \(€\)$/.test(name));
  const without = /\(sin (.+)\) · /.exec(head[at])?.[1].split(", ") ?? [];
  return { shops: view.shops.flatMap((s) => (without.includes(s.name) ? [] : [s.id])), cents: (csvNumber(last[at]) ?? 0) / 10 };
}

function csvEnds(view: DayCloseView, rows: DayCloseView["products"]) {
  const table = dayCloseCsv(view, rows, NO_FILTER).replace(/^\uFEFF/, "").trim().split(/\r?\n/).map((l) => l.split(";").map((cell) => cell.replace(/^"|"$/g, "")));
  return { head: table[0], last: table[table.length - 1] };
}

async function agree(truth: Record<number, Truth>, label = ""): Promise<void> {
  const view = await cierre();
  const [money] = [dayShopTable(view)[1]];
  const row = (name: string) => money.rows.find((r) => r.label === name || r.label.startsWith(`${name} (`))!;
  const sales = await resumen();
  const today = sales.days[0];
  const measures = dayMeasures(sales, today);
  const measure = (name: string) => measures.find((m) => m.label === name)!;
  const { text, report, head } = await night();
  const byShop = text.split("\n\n").slice(text.split("\n\n").indexOf("Por tienda") + 1);
  const said = (shop: number, name: string) => {
    const block = byShop.find((b) => b.startsWith(`Shop ${shop}\n`));
    const cell = block?.split("\n").find((l) => l.startsWith(`${name} `))?.slice(name.length).trim();
    return cell === undefined ? null : read(cell);
  };
  const productsShown = text.includes("Por producto");
  const files = [csvTotals(view, view.products, "Ventas (€)"), csvTotals(view, view.unitProducts ?? [], "Ventas (€)")];

  for (const [i, shop] of SHOPS.entries()) {
    const t = truth[shop];
    const night: Truth = t.notYet && head.closes ? { ...t, ...NOTHING } : t;
    const where = `${label} Tienda ${shop}`;
    // Takings.
    expect(read(row("Ventas").cells[i]), `${where}, Cierre`).toBe(t.revenue);
    expect(read(plain(daySum(sales, today).terms[i].value)), `${where}, Resumen`).toBe(t.revenue);
    if (head.closes) expect(head.shops[i].told.money, `${where}, night, first lines`).toBe(night.revenue);
    expect(report.shop_totals[i].money_known ? Math.round(report.shop_totals[i].revenue * 100) : null, `${where}, night`).toBe(night.revenue);
    if (productsShown) expect(said(shop, "Ventas"), `${where}, night, by shop`).toBe(night.revenue);
    if (t.revenue !== null) expect(files.reduce((sum, f) => sum + (f[i] ?? 0), 0) / 10, `${where}, CSV`).toBe(t.revenue);
    // Tickets.
    expect(row("Tickets").cells[i], `${where}, tickets`).toBe(measure("Tickets").cells[i]);
    expect(read(measure("Tickets").cells[i]), `${where}, tickets`).toBe(t.tickets === null ? null : t.tickets * 100);
    if (productsShown) expect(said(shop, "Tickets"), `${where}, night, tickets`).toBe(night.tickets === null ? null : night.tickets * 100);
    // Margin.
    expect(row("Margen").cells[i], `${where}, margin`).toBe(measure("Margen, €").cells[i]);
    expect(row("Margen,\u00a0%").cells[i], `${where}, margin %`).toBe(measure("Margen sobre venta, %").cells[i]);
    if (t.grams !== null) {
      expect(Math.round(report.shop_totals[i].gross_margin_eur * 100), `${where}, night, margin`).toBe(view.summary.shops[i].marginCents);
      const inFiles = [csvTotals(view, view.products, "Margen (€)"), csvTotals(view, view.unitProducts ?? [], "Margen (€)")].reduce((sum, f) => sum + (f[i] ?? 0), 0);
      if (view.summary.shops[i].marginPercent !== null) expect(inFiles / 10, `${where}, CSV, margin`).toBe(view.summary.shops[i].marginCents);
    }
    // Kilos and units.
    expect(view.kilos.shops[i].sold, `${where}, kilos`).toBe(t.grams);
    if (view.units) expect(view.units.shops[i].sold, `${where}, units`).toBe(t.units);
    if (night.grams !== null) {
      expect(report.shop_totals[i].grams_sold, `${where}, night, kilos`).toBe(t.grams);
      expect(report.products.reduce((sum, p) => sum + (p.by_shop[i].units_sold ?? 0), 0), `${where}, night, units`).toBe(t.units);
      const listed = report.products.reduce((sum, p) => sum + Math.round(p.by_shop[i].revenue * 100), 0);
      expect(listed + Math.round(report.shop_totals[i].without_product * 100), `${where}, night, products`).toBe(t.revenue);
    } else {
      // Where products are not known there is no figure of them at all.
      expect(report.products.every((p) => p.by_shop[i].grams_sold === 0 && p.by_shop[i].revenue === 0), where).toBe(true);
      expect(text, where).not.toMatch(new RegExp(`\\nShop ${shop} +[\\d]`));
    }
    // Waste, whatever is known of the sales.
    const [grams, n] = [t.wasteGrams ?? 0, t.wasteUnits ?? 0];
    expect(view.kilos.shops[i].waste, `${where}, waste`).toBe(grams);
    expect(view.units?.shops[i].waste ?? 0, `${where}, waste in units`).toBe(n);
    const thrown = report.spoilage.find((s) => s.shop_id === shop);
    expect([thrown?.total_grams ?? 0, (thrown?.items ?? []).reduce((sum, x) => sum + (x.units ?? 0), 0)], `${where}, night, waste`).toEqual([grams, n]);
    expect([head.shops[i].told.waste, head.shops[i].told.wasteUnits ?? 0], `${where}, night, first lines, waste`).toEqual([grams, n]);
    expect([csvTotals(view, view.products, "Merma")[i] ?? 0, (csvTotals(view, view.unitProducts ?? [], "Merma")[i] ?? 0) / 1000], `${where}, CSV, waste`).toEqual([grams, n]);
    // The drawer.
    const [drawer] = CashDaysSchema.parse(await value(db, "public.cash_days($1::smallint, $2::date, $2::date)", [shop, DAY]));
    const difference = drawer.status === "none" ? null : drawer.difference;
    const shown = view.drawer?.[i];
    if (shown) expect([shown.status, shown.status === "none" ? null : shown.difference], `${where}, drawer`).toEqual([drawer.status, difference]);
    const { cash } = head.shops[i].told;
    if (cash !== null) expect(cash.difference, `${where}, night, drawer`).toBe(difference === null ? null : Math.round(difference * 100));
  }

  // The shops together.
  const sum = (pick: (t: Truth) => number | null, only: (t: Truth) => boolean = () => true) => SHOPS.reduce((acc, s) => acc + (only(truth[s]) ? (pick(truth[s]) ?? 0) : 0), 0);
  expect(view.summary.total.revenueCents, label).toBe(sum((t) => t.revenue));
  expect(view.summary.total.tickets, label).toBe(sum((t) => t.tickets));
  const [main, byUnit] = [csvTogether(view, view.products), csvTogether(view, view.unitProducts ?? [])];
  expect(main.shops, `${label} CSV, together`).toEqual(byUnit.shops);
  expect(main.cents + byUnit.cents, `${label} CSV, together (${main.shops.join()})`).toBe(main.shops.reduce((acc, s) => acc + (truth[s].revenue ?? 0), 0));
  expect(Math.round(report.combined.revenue * 100), label).toBe(sum((t) => t.revenue, (t) => t.grams !== null));
  expect(Math.round(report.combined.gross_margin_eur * 100), label).toBe(view.summary.total.marginCents);
  expect(report.combined.tickets ?? 0, label).toBe(sum((t) => t.tickets));
  expect(view.checks.moneyGaps, label).toEqual([]);
  expect(view.shops.map((s) => s.verdict).includes("unbalanced"), label).toBe(false);

  // Compra: the units Cierre says are left, wherever they are known.
  const left = view.unitProducts?.find((p) => p.id === cola);
  const buy = (await loadPurchase(supabaseOver(inside), addDays(DAY, 1), await now())).rows.find((r) => r.id === cola);
  if (left && buy) for (const i of [0, 1, 2]) if (buy.stockByShop[i] !== null) expect(buy.stockByShop[i], `${label} Compra, Tienda ${i + 1}`).toBe(left.shops[i].closing);
}

/** The money counted in Tienda 1, ten euros short of what the tickets say. */
const count = async (counted: number) => {
  const time = (await now()).toISOString();
  await submitEntry(db, "cash_count", 1, DAY, { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted, counted_at: time });
  await end();
};

// -- the faults of the review, to the cent -------------------------------------------------------------------------------------------------

describe("the faults of the review", () => {
  it("1: a scale's lines typed before the message goes are in every figure of it", async () => {
    await kilos(1, apple, 1_235); // 2,47
    await clock("21:00");
    await lines(3, 20_100, 7); // 40,20 and 9,80
    await clock("21:45");
    let { text } = await night();
    expect(text).toMatch(/Tienda 3 +50,00 €/);
    expect(text).toMatch(/\nShop 3\nVentas +50,00 €\n/);
    expect(text).toMatch(/Manzana\n(?:.*\n)*Shop 3 +20,100 kg +40,20 €/);
    expect(text).toMatch(/Cola\n(?:.*\n)*Shop 3 +7 uds +9,80 €/);
    expect(text).not.toMatch(/\nShop 3\n(?:.+\n)*Tickets +0/);
    await units(1, 3); // 4,30
    ({ text } = await night());
    expect(text).toMatch(/Total 1 y 3 +56,77 €/);
    expect(text).toMatch(/Total Shop 1 y Shop 3\nVentas +56,77 €/);
    await agree({ 1: { revenue: 677, tickets: 2, grams: 1_235, units: 3 }, 2: NOTHING, 3: { revenue: 5_000, tickets: null, grams: 20_100, units: 7 } });
  });

  it("2: fruit and colas on the tablet and a scale's total of other sales: 106,77, and it adds up", async () => {
    await kilos(1, apple, 1_235);
    await units(1, 3);
    await clock("21:00");
    await total(1, 100);
    await clock("21:45");
    const view = await cierre();
    expect(view.summary.shops[0]).toMatchObject({ revenueCents: 10_677, paidCents: 677, scaleCents: 10_000 });
    expect(view.checks.moneyGaps).toEqual([]);
    expect(view.shops[0].verdict).not.toBe("unbalanced");
    await agree({ 1: { revenue: 10_677, tickets: null, grams: null, units: null }, 2: NOTHING, 3: NOTHING });
  });

  it("4: a minimum of 6, nothing left, last delivered 30 days ago: Compra asks for it (decision 99)", async () => {
    await clock("10:00", addDays(DAY, -30));
    const beans = await packaged("Judías", 1, { min_units: 6 }, [1]);
    await clock("11:00", addDays(DAY, -2));
    await recordSale(db, { shopId: 1, items: [{ product_id: beans, units_sold: 12, unit_price: 1.5 }] });
    // A shop that only said "none" when it counted has never had it: nothing is bought for it.
    await submitEntry(db, "counts", 2, addDays(DAY, -2), { context: "anytime", items: [{ id: crypto.randomUUID(), product_id: beans, units: 0, counted_at: (await now()).toISOString() }] });
    await clock("12:00");
    const row = async () => (await loadPurchase(supabaseOver(inside), addDays(DAY, 1), await now())).rows.find((r) => r.id === beans);
    // Tienda 1 sold on that day and not since: nobody knows the days between, so it says "at most".
    expect(await row()).toMatchObject({ crates: 1, reason: expect.stringMatching(/^Shop 1: (no queda, mínimo 6|como mucho 0 uds)$/) });
    await db.query("select public.set_min_units($1, null)", [beans]);
    expect(await row()).toBeUndefined();
  });

  it("5: five units thrown away stay in every report when «Envasados» is switched off", async () => {
    await units(1, 3);
    await waste(1, { units: 5 });
    await clock("21:45");
    await db.query("update public.feature_settings set enabled = false where key = 'packaged_goods'");
    expect((await night()).text).toMatch(/Merma\n\nShop 1\nCola +5 uds/);
    await agree({ 1: { revenue: 430, tickets: 1, grams: 0, units: 3, wasteUnits: 5 }, 2: NOTHING, 3: NOTHING });
  });

  it("7 and 8: packaged goods are in Cierre's margin at their own cost, and the sentence on a phone names the shops it adds up", async () => {
    await kilos(1, apple, 10_000);
    await kilos(2, apple, 10_000);
    await clock("21:00");
    await lines(3, 20_000, 5);
    const before = (await cierre()).summary;
    await units(1, 3);
    const view = await cierre();
    const cost = await value<number>(db, "(select sum(cost_per_unit_snapshot * units_sold)::float8 from public.sale_items where units_sold is not null)");
    expect(cost).toBeGreaterThan(3 * 1.21);
    expect(view.summary.shops[0].marginCents - before.shops[0].marginCents).toBeCloseTo(430 - cost * 100, 0);
    const { marginCents } = view.summary.total;
    expect(marginCents).toBe(view.summary.shops.reduce((sum, s) => sum + s.marginCents, 0));
    expect(plain(togetherSentence(view)!)).toMatch(new RegExp(`^Shop 1 y Shop 2: 3 tickets\\. Las 3: ${(marginCents / 100).toFixed(2).replace(".", ",")} € de margen, el \\d+ %\\.$`));
    await kilos(1, bare, 1_000);
    expect((await cierre()).summary.shops[0].linesWithoutCost).toBe(1);
  });

  it("10: «por debajo de cero» only where the stock is known, and then with the product and the amount", async () => {
    // Tienda 3 sold without a record for days: its record is below zero and is no stock.
    await clock("08:00", addDays(DAY, -6));
    const plum = await createProduct(db, { name: "Ciruela" });
    await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type) values (3, $1, 1000, 'unloading')", [plum]);
    // Tiendas 1 and 2 have sales of every day since their goods came: their stock is known.
    await clock("11:00", addDays(DAY, -1));
    for (const shop of [1, 2]) await kilos(shop, bare, 1_000);
    await clock("11:00");
    await kilos(1, apple, 1_000);
    await clock("21:00");
    await total(3, 10, { articles: 1, amount: 10, grams: 5_000, rows: [{ product_id: plum, code: "1", grams: 5_000, amount: 10 }] });
    let view = await cierre();
    const row = view.products.find((p) => p.id === plum)!;
    expect([row.shops[2].closing, row.stock[2].closing]).toEqual([-4_000, false]);
    expect(dayVerdict(view, "21:00").text).not.toContain("por debajo de cero");
    for (let i = 0; i < 3; i += 1) await kilos(1, apple, 90_000);
    view = await cierre();
    expect(view.products.find((p) => p.id === apple)!.shops[0].closing).toBe(-71_000);
    expect(plain(dayVerdict(view, "21:00").text)).toContain("hay productos por debajo de cero: Manzana −71,000 kg en Shop 1.");
  });
});

// -- the drawer --------------------------------------------------------------------------------------------------------------------------------

describe("3: a shortage that somebody else hides after the owner's answer", () => {
  const seen = async (device: string) => {
    await db.query("select public.till_seen(1::smallint, $1, now(), '{}'::date[], 'sid')", [device]);
    await end();
  };
  const sell = async (eur: number, deviceId: string) => {
    await recordSale(db, { shopId: 1, deviceId, items: [{ product_id: apple, grams_sold: 1_000, price_per_kg: eur }] });
    await end();
  };
  const save = async (more: object, actor: "staff" | "owner" = "staff") => {
    const event_id = crypto.randomUUID();
    const time = (await now()).toISOString();
    const payload = { opening_float: 100, card_total: 0, bizum_total: null, bizum_by_tickets: true, float_left: 100, counted: 100, counted_at: time, ...more };
    await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id, kind: "cash_count", shop_id: 1, day: DAY, occurred_at: time, sent_at: time, unsent_sales: 0, device_id: "A", actor, payload })]);
    await end();
    return event_id;
  };
  const owner = async (id: string, said: string) => {
    await value(db, "public.answer_silent_tablet($1::uuid, $2)", [id, said]);
    await end();
  };
  const evening = async () => CashDaysSchema.parse(await value(db, "public.cash_days(1::smallint, $1::date, $1::date)", [DAY]))[0];
  /** 21:00: fifty short. 21:20: the owner says that the other tablet was used. */
  const short = async () => {
    await clock("12:00", addDays(DAY, -1));
    await sell(50, "B");
    await seen("B");
    await clock("12:00");
    await sell(50, "A");
    await seen("A");
    await clock("21:00");
    await seen("A");
    const counted_at = (await now()).toISOString();
    const id = await save({ others_used: false, others_at: counted_at });
    expect(await evening()).toMatchObject({ status: "short", difference: -50 });
    await clock("21:20");
    await owner(id, "used");
    await clock("21:30");
    return { id, counted_at };
  };

  it("staff change the count, and the other tablet comes on: he is told, and of the count", async () => {
    const { id, counted_at } = await short();
    await save({ counted: 150, corrects: id, counted_at });
    await clock("21:40");
    await seen("B");
    const { status, history } = await evening();
    expect(status).toBe("ok");
    expect(historyLines(history, DAY).map(plain)).toEqual([
      "A las 21:00 faltaban 50,00 €.",
      "A las 21:20 dijiste que la otra tablet sí se había usado: no se podía comprobar (la otra tablet no contesta).",
      "A las 21:30 se cambió lo contado: no se podía comprobar (la otra tablet no contesta).",
      "A las 21:40 una tablet se encendió y no tenía nada sin enviar: cuadraba.",
    ]);
    expect(hiddenShortage(history)?.cents).toBe(-5_000);
    expect(plain(hiddenReason(history, DAY)!)).toBe("A las 21:00 faltaban 50,00 €. Después, se cambió lo contado. Ahora cuadra.");
  });

  it("the same with a payment noted, and with a figure forgotten first", async () => {
    const { id, counted_at } = await short();
    await save({ card_total: null, corrects: id, counted_at });
    await clock("21:35");
    await save({ card_total: 50, corrects: id, counted_at }, "owner");
    // What the owner puts right himself is his.
    await clock("21:40");
    await seen("B");
    expect(hiddenShortage((await evening()).history)).toBeNull();
    await db.exec("rollback; begin");
    await short();
    const time = (await now()).toISOString();
    await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id: crypto.randomUUID(), kind: "cash_movement", shop_id: 1, day: DAY, occurred_at: time, sent_at: time, unsent_sales: 0, device_id: "A", actor: "staff", payload: { direction: "out", reason: "supplier", amount: 50 } })]);
    await end();
    await clock("21:40");
    await seen("B");
    const { history } = await evening();
    expect(plain(hiddenReason(history, DAY)!)).toBe("A las 21:00 faltaban 50,00 €. Después, se apuntó un pago de 50,00 €. Ahora cuadra.");
  });

  it("the owner changes it himself, and the tablet comes on: nothing to ask", async () => {
    const { id, counted_at } = await short();
    await save({ counted: 150, corrects: id, counted_at }, "owner");
    await clock("21:40");
    await seen("B");
    const { status, history } = await evening();
    expect([status, hiddenShortage(history)]).toEqual(["ok", null]);
  });

  it("the tablet comes on and the shortage is there again: nothing is hidden", async () => {
    await short();
    await seen("B");
    const { status, history } = await evening();
    expect([status, hiddenShortage(history)]).toEqual(["short", null]);
  });

  it("6: a payment taken back under another day's date is written on its own evening, at once", async () => {
    await clock("12:00", addDays(DAY, -1));
    await sell(50, "A");
    await clock("21:00", addDays(DAY, -1));
    await seen("A");
    const time = (await now()).toISOString();
    const send = async (kind: string, day: string, payload: object) => {
      const event_id = crypto.randomUUID();
      const t = (await now()).toISOString();
      await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ event_id, kind, shop_id: 1, day, occurred_at: t, sent_at: t, unsent_sales: 0, device_id: "A", actor: "staff", payload })]);
      await end();
      return event_id;
    };
    const paid = await send("cash_movement", addDays(DAY, -1), { direction: "in", reason: "other", amount: 50 });
    await send("cash_count", addDays(DAY, -1), { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted: 150, counted_at: time });
    await clock("10:00");
    await send("cash_movement", DAY, { cancels: paid });
    const [{ history }] = CashDaysSchema.parse(await value(db, "public.cash_days(1::smallint, $1::date, $1::date)", [addDays(DAY, -1)]));
    expect(history.at(-1)).toMatchObject({ status: "ok", cause: "movement_back", by_owner: false, detail: { of_day: addDays(DAY, -1) } });
    expect(plain(hiddenReason(history, addDays(DAY, -1))!)).toMatch(/^A las 21:00 faltaban 50,00 €\. Después, se quitó un pago o una entrada de dinero\. Ahora cuadra\.$/);
  });
});

// -- days of every kind ------------------------------------------------------------------------------------------------------------------------

const till = (cents: number, tickets: number, grams: number, n = 0): Truth => ({ revenue: cents, tickets, grams, units: n });
const scale = (cents: number, grams: number | null = null, n: number | null = null): Truth => ({ revenue: cents, tickets: null, grams, units: n });

const KINDS: Record<string, { run: () => Promise<unknown>; truth: Record<number, Truth> }> = {
  "nothing at all": { run: async () => {}, truth: { 1: NOTHING, 2: NOTHING, 3: NOTHING } },
  "tills only": {
    run: async () => (await kilos(1, apple, 1_500), await kilos(2, apple, 700), await kilos(2, bare, 1_000)),
    truth: { 1: till(300, 1, 1_500), 2: till(340, 2, 1_700), 3: NOTHING },
  },
  "tills with packaged goods, and only packaged goods": {
    run: async () => (await kilos(1, apple, 1_500), await units(1, 3), await units(2, 1)),
    truth: { 1: till(730, 2, 1_500, 3), 2: till(150, 1, 0, 1), 3: NOTHING },
  },
  "a scale's total only": { run: async () => (await kilos(1, apple, 1_500), await total(3, 592.4)), truth: { 1: till(300, 1, 1_500), 2: NOTHING, 3: scale(59_240) } },
  "scales' totals and nothing else": { run: async () => (await total(1, 48.57), await total(3, 100.13)), truth: { 1: scale(4_857), 2: NOTHING, 3: scale(10_013) } },
  "a scale's lines": { run: async () => (await kilos(1, apple, 1_500), await lines(3, 30_000, 4)), truth: { 1: till(300, 1, 1_500), 2: NOTHING, 3: scale(6_560, 30_000, 4) } },
  "a scale's lines, some of the money without a product": { run: async () => (await kilos(1, apple, 1_500), await lines(3, 30_000, 4, 300)), truth: { 1: till(300, 1, 1_500), 2: NOTHING, 3: scale(6_860, 30_000, 4) } },
  "tickets and a scale's total": { run: async () => (await kilos(1, apple, 1_500), await units(1, 2), await total(1, 80), await kilos(2, apple, 500)), truth: { 1: scale(8_580), 2: till(100, 1, 500), 3: NOTHING } },
  "tickets and a scale's lines": { run: async () => (await kilos(1, apple, 1_500), await units(1, 2), await lines(1, 10_000, 5), await kilos(2, apple, 500)), truth: { 1: scale(3_280, 11_500, 7), 2: till(100, 1, 500), 3: NOTHING } },
  "every shop another way, and waste": {
    run: async () => (await kilos(1, apple, 1_500), await units(1, 2), await total(1, 80), await units(2, 5), await lines(3, 10_000, 5), await waste(1, { grams: 400 }), await waste(1, { units: 2 }), await waste(2, { units: 1 }), await waste(3, { grams: 900 })),
    truth: { 1: { ...scale(8_580), wasteGrams: 400, wasteUnits: 2 }, 2: { ...till(710, 1, 0, 5), wasteUnits: 1 }, 3: { ...scale(2_700, 10_000, 5), wasteGrams: 900 } },
  },
};

describe("every place says the same of a day", () => {
  it.each(Object.entries(KINDS))("%s", async (_, { run, truth }) => {
    await run();
    await clock("21:45");
    await agree(truth);
  });

  it.each(["packaged_goods", "offers", "price_mismatch", "scale_sales", "cash_count", "close_shop", "day_close", "till"])("with «%s» switched off once the day was recorded", async (key) => {
    const { run, truth } = KINDS["every shop another way, and waste"];
    await run();
    await clock("21:45");
    await db.query("delete from public.feature_settings where key = $1", [key]);
    await db.query("insert into public.feature_settings (key, shop_id, enabled, updated_by) values ($1, null, false, 'x')", [key]);
    await agree(truth, key);
  });

  it("a till that has sold nothing when the message goes before 21:30: nobody knows it, at the top and by shop", async () => {
    await kilos(1, apple, 1_500);
    await clock("21:00");
    await lines(3, 10_000, 5);
    for (const shop of SHOPS) await submitEntry(db, "day_finish", shop, DAY, {});
    await clock("21:05");
    await agree({ 1: till(300, 1, 1_500), 2: { revenue: 0, tickets: 0, grams: 0, units: 0, notYet: true }, 3: scale(2_700, 10_000, 5) });
    const { text } = await night();
    expect(text).toMatch(/Tienda 2 +s\/d/);
    expect(text).toMatch(/\nShop 2\nVentas +s\/d\nSin datos de ventas por producto\./);
  });

  it("a scale that took nothing is known to have taken 0,00 €", async () => {
    await kilos(1, apple, 1_500);
    await clock("21:00");
    await total(3, 0);
    await clock("21:05");
    const { text } = await night();
    expect(text).toMatch(/Tienda 3 +0,00 €/);
    expect(text).toMatch(/\nShop 3\nVentas +0,00 €\n/);
  });

  it("the drawer, short, and then put right by the shop", async () => {
    await kilos(1, apple, 25_000); // 50,00
    await clock("21:00");
    await count(140);
    await clock("21:45");
    const truth = { 1: till(5_000, 1, 25_000), 2: NOTHING, 3: NOTHING };
    await agree(truth);
    expect((await night()).text).toContain("faltan 10,00 €");
    await count(150);
    await agree(truth);
    expect((await night()).text).toContain("faltaban 10,00 €");
  });

  it("a card total the tickets do not have: every figure stays, and Cierre and the message say it in the same words", async () => {
    await kilos(1, apple, 25_000); // 50,00
    await kilos(1, apple, 5_000, "card"); // 10,00
    await clock("21:00");
    const typed = async (card_total: number) => {
      await submitEntry(db, "cash_count", 1, DAY, { opening_float: 100, card_total, bizum_total: 0, float_left: 100, counted: 130, counted_at: (await now()).toISOString() });
      await end();
    };
    await typed(30);
    await clock("21:45");
    const truth = { 1: till(6_000, 2, 30_000), 2: NOTHING, 3: NOTHING };
    await agree(truth);
    const view = await cierre();
    const [item] = typedFigureItems(view.shops, view.drawer ?? []);
    expect(plain(item.reason)).toContain("Tarjeta: apuntado 30,00 €, en los tickets 10,00 €. Así el cajón cuadra; sin eso faltan 20,00 €.");
    expect((await night()).text.split(plain(item.reason))).toHaveLength(2);
    await typed(10);
    await agree(truth);
    expect((await night()).text).not.toContain("Tarjeta: apuntado");
  });

  it("an opening money that is not what was left, beside a scale that explains part of the card: every figure stays", async () => {
    await clock("21:00", addDays(DAY, -1));
    await submitEntry(db, "cash_count", 1, addDays(DAY, -1), { opening_float: 100, card_total: 0, bizum_total: 0, typed_takings: 0, float_left: 100, counted: 100, counted_at: (await now()).toISOString() });
    await clock("12:00");
    await kilos(1, apple, 25_000); // 50,00
    await clock("21:00");
    await total(1, 10);
    await submitEntry(db, "cash_count", 1, DAY, { opening_float: 80, card_total: 30, bizum_total: 0, float_left: 80, counted: 110, counted_at: (await now()).toISOString() });
    await end();
    await clock("21:45");
    await agree({ 1: scale(6_000), 2: NOTHING, 3: NOTHING });
    const view = await cierre();
    const [item] = typedFigureItems(view.shops, view.drawer ?? []);
    expect(plain(item.reason)).toContain("Para abrir: apuntado 80,00 €, la noche anterior quedaron 100,00 €. Tarjeta: apuntado 30,00 €, en los tickets 0,00 €. En la balanza se vendieron 10,00 €. Así el cajón cuadra; sin eso faltan al menos 40,00 €.");
    expect((await night()).text.split(plain(item.reason))).toHaveLength(2);
  });

  it("a till tried for a minute in the shop with the scale: its day is as known as any other", async () => {
    const turn = async (enabled: boolean) => {
      const revision = await value<number>(db, "(select coalesce(max(id), 0) from public.feature_setting_changes)::int");
      await value(db, "public.set_feature_settings($1::jsonb, $2::bigint, 'owner')", [JSON.stringify([{ key: "till", shop_id: 3, enabled }]), revision]);
    };
    await kilos(1, apple, 1_500);
    await clock("12:00");
    await turn(true);
    await clock("12:01");
    await turn(false);
    await clock("21:00");
    await lines(3, 30_000, 4);
    await clock("21:45");
    await agree({ 1: till(300, 1, 1_500), 2: NOTHING, 3: scale(6_560, 30_000, 4) });
    const view = await cierre();
    expect([view.shops[2].partDay, view.shops[2].state]).toEqual([false, "detail"]);
  });

  it("his cases of a packaged product, through a transfer that lifts the shop over its minimum, and a closed day", async () => {
    // A case each in Tienda 1 and 2, minimum 11, and three sold in Tienda 1; then one comes over from Tienda 2.
    const beans = await packaged("Judías", 1, { min_units: 11 }, [1, 2]);
    await recordSale(db, { shopId: 1, items: [{ product_id: beans, units_sold: 3, unit_price: 1.5 }] });
    const next = addDays(DAY, 1);
    const written_at = (await now()).toISOString();
    await value(db, "public.save_purchase_order($1::date, $2::jsonb)", [next, JSON.stringify({ lines: [{ product_id: beans, crates: 4, calculated: 1, written_at }] })]);
    const order = async () => {
      const { view, data, switches } = await loadOrdering(supabaseOver(inside), next, await now(), loadFeatureOverrides(supabaseOver(inside)));
      return applyOrder(view, data!, switches);
    };
    const his = (view: Awaited<ReturnType<typeof order>>) => view.rows.find((r) => r.id === beans);
    const before = await order();
    expect(his(before)).toMatchObject({ crates: 4, stockByShop: [9, 12, null], own: { calculated: 1, mine: 4 } });
    const { transfer } = await value<{ transfer: { id: string } }>(db, "public.request_stock_transfer(2::smallint, 1::smallint, $1, 1)", [beans]);
    await value(db, "public.approve_stock_transfer($1)", [transfer.id]);
    const moved = await order();
    // Tienda 2 is empty now, so there is something to buy for it; its goods come back and there is nothing.
    expect(his(moved)).toMatchObject({ crates: 4, stockByShop: [21, 0, null], own: { mine: 4 } });
    await submitEntry(db, "counts", 2, DAY, { context: "anytime", items: [{ id: crypto.randomUUID(), product_id: beans, units: 13, counted_at: (await now()).toISOString(), answers: { far_off: "yes" } }] });
    const after = await order();
    expect(his(after)).toMatchObject({ crates: 4, stockByShop: [21, 13, null], own: { calculated: 0, mine: 4 }, doubt: "Ya no hace falta por el mínimo: Shop 1 tiene 21 uds, Shop 2 tiene 13 uds; el mínimo es 11" });
    expect(after.order!.total).toEqual(before.order!.total);
    expect(purchaseCsv(after.rows, { view: after })).toContain("Judías");
    const left = (await cierre()).unitProducts!.find((p) => p.id === beans)!;
    expect(his(after)!.stockByShop.slice(0, 2)).toEqual(left.shops.slice(0, 2).map((s) => s.closing));
    // The shops close that day: nothing is asked for, and what he wrote is there when they do not.
    await db.query("insert into public.calendar_events (event_date, event_name, shops_closed) values ($1, 'Fiesta', true)", [next]);
    const closed = await order();
    expect([closed.closed !== null, his(closed)]).toEqual([true, undefined]);
    await db.query("delete from public.calendar_events where event_date = $1", [next]);
    expect(his(await order())).toMatchObject({ crates: 4 });
  });

  it("days made up at random", async () => {
    let seed = 20_270_102;
    const upTo = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let day = 0; day < 30; day += 1) {
      const truth: Record<number, Truth> = {};
      const story: string[] = [];
      for (const shop of SHOPS) {
        let [cents, tickets, grams, n] = [0, 0, 0, 0];
        if (shop !== 3) {
          for (let i = upTo(4); i > 0; i -= 1) {
            if (upTo(2) === 0) {
              const g = 5 * (1 + upTo(900));
              await kilos(shop, upTo(4) === 0 ? bare : apple, g, ["cash", "card", "bizum"][upTo(3)]);
              [cents, grams] = [cents + g / 5, grams + g];
            } else {
              const u = 1 + upTo(6);
              await units(shop, u);
              [cents, n] = [cents + Math.floor(u / 2) * 280 + (u % 2) * 150, n + u];
            }
            tickets += 1;
          }
        }
        const way = shop === 3 || upTo(3) === 0 ? upTo(4) : 0;
        story.push(`${shop}: ${tickets} tickets, scale ${way}`);
        if (way === 1) {
          const t = 100 * (1 + upTo(500));
          await total(shop, t / 100);
          truth[shop] = scale(cents + t);
        } else if (way > 1) {
          const [g, u, no] = [500 * (10 + upTo(40)), 1 + upTo(9), way === 3 ? 10 * upTo(20) : 0];
          await lines(shop, g, u, no);
          truth[shop] = scale(cents + g / 5 + u * 140 + no, grams + g, n + u);
        } else truth[shop] = tickets === 0 ? NOTHING : till(cents, tickets, grams, n);
        if (upTo(3) === 0) {
          await waste(shop, { grams: 700 });
          truth[shop] = { ...truth[shop], wasteGrams: 700 };
        }
        if (upTo(3) === 0) {
          await waste(shop, { units: 2 });
          truth[shop] = { ...truth[shop], wasteUnits: 2 };
        }
      }
      await clock("21:45");
      await agree(truth, `day ${day} (${story.join("; ")})`);
      await db.exec("rollback; begin");
    }
  }, 600_000);
});
