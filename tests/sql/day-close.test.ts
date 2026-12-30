import { describe, expect, it } from "vitest";
import { loadDayClose } from "@/lib/day-close/data";
import type { DayCloseProduct, DayCloseView } from "@/lib/day-close/types";
import { loadNightlyInputs } from "@/lib/reports/nightly-data";
import { loadNight } from "@/lib/reports/night-data";
import { buildNightlyReport } from "@/lib/reports/nightly-report";
import { roundHalfUp, toCents } from "@/lib/money";
import { addDays, madridToday } from "@/lib/time";
import { insertMovement, insertSale } from "../support/day-close-fixtures";
import { supabaseOver } from "../support/pglite-supabase";
import {
  asRole,
  createProduct,
  createTestDb,
  expectRpcError,
  ingest,
  invoicePayload,
  madridInstant,
  publish,
  recordSale,
  rows,
  setupTestDb,
  unload,
  value,
} from "./helpers";

/** public.day_close (20261228100000) and the view model /admin/cierre builds from it. */

const db = setupTestDb();

const view = (day: string): Promise<DayCloseView> => loadDayClose(supabaseOver(db()), day);

function product(v: DayCloseView, name: string): DayCloseProduct {
  const found = v.products.find((p) => p.name === name);
  if (!found) throw new Error(`${name} is not in the day close of ${v.day}`);
  return found;
}

/** Shop 1 is index 0. */
const shop = (v: DayCloseView, name: string, n = 1) => product(v, name).shops[n - 1];

/** The view holds margin % unrounded; the message prints it rounded once, to one decimal. */
const expectPercent = (shown: number | null, printed: number | null) => {
  if (printed === null) expect(shown).toBeNull();
  else expect(roundHalfUp(shown ?? Number.NaN, 1)).toBe(printed);
};

describe("day_close", () => {
  it("counts a sale synced later on the day it was made, and says the day changed", async () => {
    const id = await createProduct(db(), { name: "Pera offline", pricePerKg: 2 });
    await insertMovement(db(), { shop: 1, product: id, grams: 5_000, type: "unloading", at: "2027-02-01T08:00:00+01:00" });
    // Charged on the 3rd at 20:00 by an offline till, synced on the 5th.
    await insertSale(db(), { shop: 1, at: "2027-02-03T20:00:00+01:00", received: "2027-02-05T09:00:00+01:00", items: [{ product: id, grams: 1_234 }] });

    const made = await view("2027-02-03");
    expect(shop(made, "Pera offline")).toMatchObject({ opening: 5_000, sold: 1_234, closing: 3_766, difference: 0, revenueCents: 247 });
    expect(made.lateSales).toEqual({ tickets: 1, totalCents: 247, laterDayTickets: 1, shopIndexes: [0] });
    expect(made.shops.map((s) => [s.state, s.verdict])).toEqual([
      ["detail", "balanced"],
      ["missing", "unchecked"],
      ["missing", "unchecked"],
    ]);

    const synced = await view("2027-02-05");
    expect(shop(synced, "Pera offline")).toMatchObject({ opening: 3_766, sold: 0, closing: 3_766, difference: 0 });
    expect(synced.lateSales.tickets).toBe(0);
  });

  it("flags a sale as arriving after the closing message from 21:30 Madrid, in winter and in summer", async () => {
    const id = await createProduct(db(), { name: "Higo tarde", pricePerKg: 2 });
    // 2027-01-12 is CET (UTC+1), 2027-07-12 CEST (UTC+2).
    for (const [day, offset] of [
      ["2027-01-12", "+01:00"],
      ["2027-07-12", "+02:00"],
    ] as const) {
      await insertSale(db(), { shop: 2, at: `${day}T12:00:00${offset}`, received: `${day}T21:29:59${offset}`, items: [{ product: id, grams: 100 }] });
      await insertSale(db(), { shop: 2, at: `${day}T12:00:00${offset}`, received: `${day}T21:30:00${offset}`, items: [{ product: id, grams: 500 }] });
      expect((await view(day)).lateSales, day).toEqual({ tickets: 1, totalCents: 100, laterDayTickets: 0, shopIndexes: [1] });
    }
  });

  it.each([
    // Spring forward: the Madrid day has 23 hours.
    ["2027-03-28", "2027-03-27T23:00:00Z", "2027-03-28T22:00:00Z"],
    // Fall back: 25 hours, and 02:00-03:00 happens twice.
    ["2027-10-31", "2027-10-30T22:00:00Z", "2027-10-31T23:00:00Z"],
    ["2026-10-25", "2026-10-24T22:00:00Z", "2026-10-25T23:00:00Z"],
  ])("puts each movement on its Madrid day around the clock change of %s", async (day, start, end) => {
    const id = await createProduct(db(), { name: `Cambio ${day}`, pricePerKg: 2 });
    const before = new Date(Date.parse(start) - 1_000).toISOString();
    const last = new Date(Date.parse(end) - 1_000).toISOString();
    await insertMovement(db(), { shop: 3, product: id, grams: 10_000, type: "unloading", at: "2026-10-01T10:00:00Z" });
    for (const [at, grams] of [
      [before, 1],
      [start, 10],
      [last, 100],
      [end, 1_000],
    ] as const) {
      await insertSale(db(), { shop: 3, at, items: [{ product: id, grams }] });
      await insertMovement(db(), { shop: 3, product: id, grams: -grams * 2, type: "spoilage", at });
    }
    const name = `Cambio ${day}`;
    const [previous, current, next] = await Promise.all([view(addDays(day, -1)), view(day), view(addDays(day, 1))]);
    expect(shop(previous, name, 3)).toMatchObject({ sold: 1, waste: 2, closing: 9_997, difference: 0 });
    expect(shop(current, name, 3)).toMatchObject({ opening: 9_997, sold: 110, waste: 220, closing: 9_667, difference: 0 });
    expect(shop(next, name, 3)).toMatchObject({ opening: 9_667, sold: 1_000, waste: 2_000, closing: 6_667, difference: 0 });
  });

  it("raises the exceptions with their exact thresholds", async () => {
    const day = "2027-05-10";
    const make = async (name: string, opening: number) => {
      const id = await createProduct(db(), { name, pricePerKg: 2 });
      if (opening !== 0) await insertMovement(db(), { shop: 1, product: id, grams: opening, type: "unloading", at: "2027-05-09T08:00:00+02:00" });
      return id;
    };
    // The shop sold on the day of the delivery, so its stock is current.
    await insertSale(db(), { shop: 1, at: "2027-05-09T12:00:00+02:00", items: [{ product: await make("Relleno", 1_000), grams: 1 }] });
    const waste = (id: string, grams: number) => insertMovement(db(), { shop: 1, product: id, grams: -grams, type: "spoilage", at: `${day}T13:00:00+02:00` });
    const sell = (id: string, grams: number, price?: number) => insertSale(db(), { shop: 1, at: `${day}T11:00:00+02:00`, items: [{ product: id, grams, price }] });

    await waste(await make("Merma 5 %", 10_000), 500);
    await waste(await make("Merma 5,01 %", 10_000), 501);
    await waste(await make("Merma 499 g", 1_000), 499);
    await sell(await make("Quedan 99", 1_099), 1_000);
    await sell(await make("Quedan 100", 1_100), 1_000);
    await sell(await make("Quedan 0", 1_000), 1_000);
    await sell(await make("Negativo", 0), 500);
    await sell(await make("Otro precio", 2_000), 1_000, 1.5);

    const v = await view(day);
    const flags = Object.fromEntries(
      ["Merma 5 %", "Merma 5,01 %", "Merma 499 g", "Quedan 99", "Quedan 100", "Quedan 0", "Negativo", "Otro precio"].map((name) => {
        const p = product(v, name);
        return [name, { negative: p.negative, highWaste: p.highWaste, soldOut: p.soldOut, offList: p.offList }];
      }),
    );
    const none = { negative: [], highWaste: [], soldOut: [], offList: [] };
    expect(flags).toEqual({
      "Merma 5 %": none,
      "Merma 5,01 %": { ...none, highWaste: [0] },
      "Merma 499 g": none,
      "Quedan 99": { ...none, soldOut: [0] },
      "Quedan 100": none,
      "Quedan 0": { ...none, soldOut: [0] },
      Negativo: { ...none, negative: [0] },
      "Otro precio": { ...none, offList: [0] },
    });
    expect(v.offList).toEqual([expect.objectContaining({ name: "Otro precio", soldPriceCents: 150, listPriceCents: 200, lines: 1 })]);
    // The line took what 1,50 €/kg gives, not what 2,00 would have.
    const [line] = await rows<{ diff: number }>(
      db(),
      `select (sum(si.line_total - round(si.grams_sold::numeric * 2.00 / 1000, 2)) * 100)::int as diff
         from public.sale_items si join public.products p on p.id = si.product_id where p.name = 'Otro precio'`,
    );
    expect(v.offList[0].differenceCents).toBe(line.diff);
    expect(v.offList[0].differenceCents).toBeLessThan(0);
    expect(product(v, "Otro precio").crateSize).toBe(10_000);
    expect(v.review.map((r) => r.kind)).toContain("off_list");
    expect(v.shops[0].verdict).toBe("balanced");
    expect(v.checks.rowsWithDifference).toBe(0);
  });

  it("shows every disagreement between a record and the ledger instead of hiding it", async () => {
    const day = "2027-06-15";
    const at = `${day}T10:00:00+02:00`;
    const before = "2027-06-01T10:00:00+02:00";
    const stocked = async (name: string) => {
      const id = await createProduct(db(), { name, pricePerKg: 2 });
      await insertMovement(db(), { shop: 1, product: id, grams: 1_000, type: "unloading", at: before });
      await insertMovement(db(), { shop: 2, product: id, grams: 1_000, type: "unloading", at: before });
      return id;
    };

    // A 'sale' row without its sale line, a sale line without its ledger row, a manual
    // 'unloading' correction, and an approved transfer that never moved stock.
    const orphan = await stocked("Venta sin tique");
    await insertMovement(db(), { shop: 1, product: orphan, grams: -300, type: "sale", at });
    const unposted = await stocked("Tique sin stock");
    await insertSale(db(), { shop: 1, at, items: [{ product: unposted, grams: 200 }] });
    await db().query("alter table public.inventory_ledger disable trigger user");
    await db().query("delete from public.inventory_ledger where product_id = $1 and movement_type = 'sale'", [unposted]);
    await db().query("alter table public.inventory_ledger enable trigger user");
    const corrected = await stocked("Corrección a mano");
    await insertMovement(db(), { shop: 1, product: corrected, grams: 50, type: "unloading", at });
    const lost = await stocked("Traspaso sin mover");
    await db().query(
      `insert into public.stock_transfers (from_shop_id, to_shop_id, product_id, crates_requested, grams_amount, status, requested_at, resolved_at)
       values (1, 2, $1, 1, 400, 'approved', $2, $2)`,
      [lost, at],
    );

    // Shop 2 sells too, so its transfer can be checked.
    await insertSale(db(), { shop: 2, at, items: [{ product: lost, grams: 100 }] });

    const v = await view(day);
    expect(shop(v, "Venta sin tique").difference).toBe(-300);
    expect(product(v, "Venta sin tique").gaps).toEqual([{ shopIndex: 0, source: "sold", records: 0, ledger: 300 }]);
    expect(shop(v, "Tique sin stock").difference).toBe(200);
    expect(product(v, "Tique sin stock").gaps).toEqual([{ shopIndex: 0, source: "sold", records: 200, ledger: 0 }]);
    expect(shop(v, "Corrección a mano").difference).toBe(50);
    expect(product(v, "Corrección a mano").gaps).toEqual([{ shopIndex: 0, source: "received", records: 0, ledger: 50 }]);
    expect(shop(v, "Traspaso sin mover", 1).difference).toBe(400);
    expect(shop(v, "Traspaso sin mover", 2).difference).toBe(-400);
    expect(product(v, "Traspaso sin mover").gaps.map((g) => g.source)).toEqual(["transferOut", "transferIn"]);
    expect(v.checks).toMatchObject({ verdict: "unbalanced", rowsWithDifference: 5, moneyGaps: [] });
  });

  it("compares what the till headers say was paid with the sale lines", async () => {
    const day = "2027-06-20";
    const id = await createProduct(db(), { name: "Cobro cambiado", pricePerKg: 2 });
    const cash = await insertSale(db(), { shop: 2, at: `${day}T10:00:00+02:00`, items: [{ product: id, grams: 1_000 }] });
    await insertSale(db(), { shop: 2, at: `${day}T11:00:00+02:00`, payment: "card", items: [{ product: id, grams: 500 }] });
    await insertSale(db(), { shop: 2, at: `${day}T12:00:00+02:00`, payment: "bizum", items: [{ product: id, grams: 250 }] });
    const before = await view(day);
    expect(before.summary.shops[1]).toMatchObject({ revenueCents: 350, paidCents: 350, cashCents: 200, cardCents: 100, bizumCents: 50, tickets: 3, paidTickets: 3 });
    expect(before.checks.moneyGaps).toEqual([]);

    await db().query("update public.sales set total_amount = 1.00 where id = $1", [cash]);
    const after = await view(day);
    expect(after.checks).toMatchObject({ verdict: "unbalanced", moneyGaps: [{ shopIndex: 1, revenueCents: 350, paidCents: 250, tickets: 3, paidTickets: 3 }] });
  });

  it("matches deliveries with the publish apportioning and lists crates not yet published", async () => {
    const today = madridToday();
    const res = await ingest(
      db(),
      invoicePayload({ number: "DC-1", lines: [{ name: "Cereza descarga", crates: 7, grams: 50_003, cost: 2, price: 3 }] }),
    );
    const line = res.lines[0].invoice_line_id;
    await unload(db(), line, 1, 3);
    await unload(db(), line, 2, 2);
    await unload(db(), line, 3, 1);

    const draft = await view(today);
    const crates = draft.unpublished.filter((u) => u.name === "Cereza descarga").sort((a, b) => a.shopIndex - b.shopIndex);
    expect(crates.map((u) => [u.shopIndex, u.crates])).toEqual([
      [0, 3],
      [1, 2],
      [2, 1],
    ]);

    await publish(db(), [{ invoice_line_id: line, final_retail_price_per_kg: 3 }]);
    await unload(db(), line, 3, 1); // recorded on a published line: posts at once
    const v = await loadDayClose(supabaseOver(db()), today, { openDay: true }); // as the page reads today
    const p = product(v, "Cereza descarga");
    expect(p.shops.map((f) => f.received)).toEqual([21_429, 14_287, 14_287]);
    expect(p.shops.map((f) => f.difference)).toEqual([0, 0, 0]);
    expect(p.gaps).toEqual([]);
    expect(p.unpublishedCrates).toEqual([0, 0, 0]);
    expect(p.total.received).toBe(50_003);
  });

  it("gives no verdict and no figures for a shop-day without sales, unless it was a holiday", async () => {
    const id = await createProduct(db(), { name: "Sin ventas", pricePerKg: 2 });
    await insertMovement(db(), { shop: 1, product: id, grams: 4_000, type: "unloading", at: "2027-03-01T08:00:00+01:00" });
    await insertMovement(db(), { shop: 3, product: id, grams: -100, type: "spoilage", at: "2027-03-09T10:00:00+01:00" });
    await insertMovement(db(), { shop: 1, product: id, grams: -600, type: "spoilage", at: "2027-03-09T11:00:00+01:00" });
    await insertSale(db(), { shop: 2, at: "2027-03-09T10:00:00+01:00", items: [{ product: id, grams: 300 }] });

    const past = await view("2027-03-09");
    expect(past.shops.map((s) => [s.state, s.verdict, s.salesKnown])).toEqual([
      ["missing", "unchecked", false],
      ["detail", "balanced", true],
      ["missing", "unchecked", false],
    ]);
    expect(past.checks.verdict).toBe("unchecked");
    const p = product(past, "Sin ventas");
    // Shop 1 has sold nothing on record since its delivery, shop 3 nothing that day: stock unknown.
    expect(p.stock).toEqual([
      { opening: false, closing: false },
      { opening: true, closing: true },
      { opening: true, closing: false },
    ]);
    expect(p.coverage).toEqual({ opening: "partial", closing: "partial" });
    expect(p.total).toMatchObject({ sold: 300, waste: 700, closing: -300, revenueCents: 60 });
    expect(p.negative).toEqual([1]);
    expect(p.highWaste).toEqual([]);
    expect(p.wasteUnjudged).toEqual([0]);

    // The day still running never counts against a shop with its till on; earlier days without sales still do.
    const tillOn = [{ key: "till", shop_id: null, enabled: true, baseline: false }];
    const openDay = await loadDayClose(supabaseOver(db()), "2027-03-09", { openDay: true, overrides: tillOn });
    expect(product(openDay, "Sin ventas").stock.map((s) => s.closing)).toEqual([false, true, true]);
    // With the till off (as this database has it) the scale sells without a record from 06:00.
    const scale = await loadDayClose(supabaseOver(db()), "2027-03-09", { openDay: true, now: new Date("2027-03-09T12:00:00+01:00") });
    expect(product(scale, "Sin ventas").stock.map((s) => s.closing)).toEqual([false, true, false]);

    // 6 December 2027 is a holiday of the calendar: nothing sold there is not missing.
    const holiday = await view("2027-12-06");
    expect(holiday.shops.map((s) => [s.state, s.closure])).toEqual([
      ["closed", "Día de la Constitución"],
      ["closed", "Día de la Constitución"],
      ["closed", "Día de la Constitución"],
    ]);
    expect(holiday.checks.verdict).toBe("balanced");
  });

  it("answers only the service role, and rejects a missing day", async () => {
    await expect(asRole(db(), "authenticated", { app_role: "owner" }, (tx) => tx.query("select public.day_close('2027-01-01')"))).rejects.toThrow(
      /permission denied/,
    );
    await expect(asRole(db(), "anon", null, (tx) => tx.query("select public.day_close('2027-01-01')"))).rejects.toThrow(/permission denied/);
    await expectRpcError(value(db(), "public.day_close(null)"), "INVALID_PAYLOAD");
  });

  it("is re-runnable", async () => {
    const { readSql } = await import("./helpers");
    await db().exec(readSql("supabase/migrations/20261228100000_day_close.sql"));
    expect(await rows(db(), "select 1 from pg_proc where proname = 'day_close'")).toHaveLength(1);
  });
});

describe("current stock (stock_currency)", () => {
  it("needs sales per product on every opening day since the delivery; holidays do not count", async () => {
    const fresh = await createTestDb();
    try {
      const make = async (name: string, at: string) => {
        const id = await createProduct(fresh, { name, pricePerKg: 2 });
        await insertMovement(fresh, { shop: 1, product: id, grams: 9_000, type: "unloading", at });
        return id;
      };
      const early = await make("Lechuga", "2027-11-29T08:00:00+01:00");
      for (const day of ["2027-11-29", "2027-11-30", "2027-12-02", "2027-12-03", "2027-12-04", "2027-12-05", "2027-12-07"]) {
        await insertSale(fresh, { shop: 1, at: `${day}T12:00:00+01:00`, items: [{ product: early, grams: 100 }] });
      }
      // Delivered after the shop's last day without sales (1 December).
      await make("Acelga", "2027-12-02T08:00:00+01:00");

      const client = supabaseOver(fresh);
      const stockOf = async (day: string, name: string) => product(await loadDayClose(client, day), name).stock[0];
      expect(await stockOf("2027-11-30", "Lechuga")).toEqual({ opening: true, closing: true });
      expect(await stockOf("2027-12-01", "Lechuga")).toEqual({ opening: true, closing: false });
      expect(await stockOf("2027-12-02", "Lechuga")).toEqual({ opening: false, closing: false });
      // 6 December is a holiday: no sales then is not a gap, but 1 December still is.
      expect(await stockOf("2027-12-07", "Acelga")).toEqual({ opening: true, closing: true });
      expect(await stockOf("2027-12-07", "Lechuga")).toEqual({ opening: false, closing: false });
    } finally {
      await fresh.close();
    }
  });
});

describe("a movement kind added later", () => {
  it("gets its own figure in the equation: no false break, nothing folded in", async () => {
    const other = await createTestDb();
    try {
      await other.exec("alter type public.movement_type add value 'shelf_count'");
      await other.exec("alter table public.inventory_ledger drop constraint inventory_ledger_sign_check");
      const id = await createProduct(other, { name: "Recuento", pricePerKg: 2 });
      await insertMovement(other, { shop: 1, product: id, grams: 3_000, type: "unloading", at: "2027-04-01T08:00:00+02:00" });
      await insertMovement(other, { shop: 1, product: id, grams: -120, type: "shelf_count", at: "2027-04-02T21:00:00+02:00" });
      await insertSale(other, { shop: 1, at: "2027-04-02T12:00:00+02:00", items: [{ product: id, grams: 200 }] });
      const v = await loadDayClose(supabaseOver(other), "2027-04-02");
      expect(v.otherKinds).toEqual(["shelf_count"]);
      expect(shop(v, "Recuento")).toMatchObject({ opening: 3_000, sold: 200, waste: 0, closing: 2_680, other: { shelf_count: -120 }, difference: 0 });
      expect(product(v, "Recuento").total.other).toEqual({ shelf_count: -120 });
      expect(v.shops[0].verdict).toBe("balanced");
    } finally {
      await other.close();
    }
  });
});

describe("agreement with the nightly report", () => {
  it("shows the same figures as the 21:30 message for the same day", async () => {
    const seeded = await createTestDb({ seed: true });
    try {
      const today = madridToday();
      const [lettuce, orange] = await rows<{ id: string }>(seeded, "select id from public.products where name in ('Lechuga', 'Naranja') order by name");
      await recordSale(seeded, { shopId: 1, payment: "card", items: [{ product_id: orange.id, grams_sold: 1_230, price_per_kg: 1.79 }] });
      await recordSale(seeded, { shopId: 2, items: [{ product_id: lettuce.id, grams_sold: 500, price_per_kg: 1.5 }] });
      await seeded.query("select public.record_spoilage(gen_random_uuid(), 3::smallint, $1, 250)", [lettuce.id]);

      const client = supabaseOver(seeded);
      // As seen when the message goes out, whatever the hour of this run: before 06:00 the shop on its scale has not begun to sell.
      const now = new Date(await madridInstant(seeded, today, "21:30"));
      for (const day of [today, addDays(today, -1)]) {
        const report = buildNightlyReport(await loadNightlyInputs(client, day));
        const v = await loadDayClose(client, day, { openDay: day === today, now });

        // Every shop's money, a scale's total too: in the lines above the products (closing_overview and shop_day_sales).
        const night = await loadNight(client, day, []);
        const known = (i: number) => v.summary.shops[i].moneyKnown && v.shops[i].state !== "not_yet";
        expect(night.shops.map((shop) => shop.told.money), day).toEqual(v.shops.map((_, i) => (known(i) ? v.summary.shops[i].revenueCents : null)));
        expect(night.shops.every((shop) => shop.told.money !== 0), day).toBe(true);
        const onScale = v.shops.map((shop) => shop.state === "total");
        for (const [i, total] of report.shop_totals.entries()) {
          // Its products and tickets are not known: the blocks below say "sin datos" for it.
          if (onScale[i]) continue;
          expect(v.summary.shops[i], `${day} ${total.shop_name}`).toMatchObject({
            name: total.shop_name,
            revenueCents: toCents(total.revenue),
            tickets: total.tickets ?? 0,
            marginCents: toCents(total.gross_margin_eur),
            linesWithoutCost: total.lines_without_cost,
          });
          expectPercent(v.summary.shops[i].marginPercent, total.margin_percent);
        }
        expect(v.summary.total).toMatchObject({
          revenueCents: toCents(report.combined.revenue) + onScale.reduce((sum, yes, i) => sum + (yes ? v.summary.shops[i].revenueCents : 0), 0),
          tickets: report.combined.tickets,
          marginCents: toCents(report.combined.gross_margin_eur),
        });
        expectPercent(v.summary.total.marginPercent, report.combined.margin_percent);
        expect(report.products.length, day).toBeGreaterThan(0);
        for (const line of report.products) {
          const p = v.products.find((x) => x.id === line.product_id);
          expect(p?.shops.map((f) => [f.sold, f.revenueCents]), line.product_name).toEqual(line.by_shop.map((s) => [s.grams_sold, toCents(s.revenue)]));
          // "Sin vender" in the message: the shops whose stock is known, negative balances as 0; only current for today.
          const unsold = p?.shops.reduce((acc, f, i) => acc + (p.stock[i].closing ? Math.max(0, f.closing) : 0), 0);
          if (day === today && line.stock_grams !== null) expect(unsold, line.product_name).toBe(line.stock_grams);
        }
        expect(v.shops.map((_, i) => v.products.reduce((acc, p) => acc + p.shops[i].waste, 0))).toEqual(
          v.shops.map((s) => report.spoilage.find((x) => x.shop_id === s.id)?.total_grams ?? 0),
        );
        expect(v.offList.map((o) => [o.name, o.soldPriceCents, o.listPriceCents, o.lines])).toEqual(
          report.price_mismatches.flatMap((s) => s.items.map((i) => [i.product_name, toCents(i.sold_price_per_kg), toCents(i.list_price_per_kg), i.lines])),
        );
        // The demo seed posts its delivery "today" and its sales before: still no unexplained gap.
        // Shop 3 charges on its scale, so there are no sales per product to check it against: that is not a difference.
        expect(v.checks, day).toMatchObject({ verdict: "unchecked", rowsWithDifference: 0 });
      }
    } finally {
      await seeded.close();
    }
  });
});
