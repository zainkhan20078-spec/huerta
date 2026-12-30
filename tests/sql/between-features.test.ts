import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { typedDifference, typedLines, typedSentence } from "@/lib/closing/typed-figures";
import { loadDrawers } from "@/lib/admin/cash-data";
import { loadClosingLines } from "@/lib/day-close/closing-lines-data";
import { loadDayClose } from "@/lib/day-close/data";
import { typedFigureItems } from "@/lib/day-close/hidden-short";
import { dayVerdict } from "@/lib/day-close/words";
import { loadFeatureOverrides } from "@/lib/features/server";
import { readAdvice } from "@/lib/forecast/data";
import { shopFacts } from "@/lib/forecast/shop-facts";
import { createMorningForecastJob } from "@/lib/forecast/morning-job";
import { purchaseCsv } from "@/lib/purchase/csv";
import { loadOrdering, loadPurchase } from "@/lib/purchase/data";
import { applyOrder } from "@/lib/purchase/order";
import { purchaseGroups } from "@/lib/purchase/view";
import { morningLines } from "@/lib/reports/night-format";
import { loadNight } from "@/lib/reports/night-data";
import { composeNight } from "@/lib/reports/nightly-job";
import { toldOf } from "@/lib/reports/night";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createTestDb, EVERY_DAY, madridInstant, migrationFiles, readSql, recordSale, rows, setNow, setOpeningDays, setTills, submitEntry, unload, value, type SaleItem } from "./helpers";

/** What the last attack on the whole app found between two features that each work: one file, one case each (migration 20270105000000). */
const DAY = "2027-02-03";
const NEXT = addDays(DAY, 1);
let db: PGlite;
const client = () => supabaseOver(db);
const clock = async (time: string, d = DAY) => {
  const at = await madridInstant(db, d, time);
  await setNow(db, at);
  return at;
};
const now = async () => new Date(await value<string>(db, "now()::text"));
const plain = (text: string) => text.replace(/\u00a0/g, " ");
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<typeof import("@/lib/supabase/server")>()), getServiceClient: () => supabaseOver(db) }));

beforeEach(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await clock("05:00", addDays(DAY, -9));
  await setTills(db, [1, 2]);
  for (const s of [1, 2, 3]) await setOpeningDays(db, s, EVERY_DAY, addDays(DAY, -60));
  await db.query("insert into public.feature_settings (key, shop_id, enabled, updated_by) select k, null, true, 'x' from unnest(array['close_shop','cash_count','packaged_goods']) k");
});
afterEach(() => db.close());

let invoice = 0;
type Goods = { name: string; crates: number; min?: number };
const ingest = async (g: Goods) =>
  (await value<{ lines: { invoice_line_id: string; product_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [
    JSON.stringify({
      supplier_name: "Proveedor", invoice_number: `B${(invoice += 1)}`,
      lines: [g.min !== undefined
        ? { normalized_product_name: g.name, category_bracket: "Envasados", crates_bought: g.crates, line_amount: g.crates * 12, units_per_case: 12, iva_percent: 21 }
        : { normalized_product_name: g.name, category_bracket: "Fruta", crates_bought: g.crates, total_weight_grams: g.crates * 10_000, cost_per_kg: 1, final_retail_price_per_kg: 2 }],
    }),
  ])).lines[0];
const publish = (line: { invoice_line_id: string }, g: Goods) =>
  value(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify([{ invoice_line_id: line.invoice_line_id, markup_percent: 35, is_promo: false, ...(g.min !== undefined ? { final_unit_price: 1.5, min_units: g.min } : { final_retail_price_per_kg: 2 }) }])]);
async function stocked(g: Goods, shops: readonly number[]): Promise<string> {
  const line = await ingest({ ...g, crates: g.crates * shops.length });
  for (const s of shops) await unload(db, line.invoice_line_id, s, g.crates);
  await publish(line, g);
  return line.product_id;
}
const sell = (shopId: number, items: SaleItem[], payment = "cash") => recordSale(db, { shopId, items, payment });
const kilos = (product_id: string, grams_sold: number): SaleItem[] => [{ product_id, grams_sold, price_per_kg: 2 }];

describe("1: his own number of a packaged product", () => {
  const order = async () => {
    const { view, data, switches } = await loadOrdering(client(), NEXT, await now(), loadFeatureOverrides(client()));
    const seen = applyOrder(view, data!, switches);
    const message = (await createMorningForecastJob(() => client(), () => new Date()).compute(NEXT)).message!.text;
    return { seen, row: seen.rows.find((r) => r.name === "Judías"), message: plain(typeof message === "string" ? message : message("plain", "es")) };
  };
  it("stays on the screen, in the total, the file and the message when the shop has more than its minimum by now, and says why", async () => {
    await clock("08:00", addDays(DAY, -1));
    const beans = await stocked({ name: "Judías", crates: 1, min: 6 }, [1]);
    await clock("12:00");
    await sell(1, [{ product_id: beans, units_sold: 9, unit_price: 1.5 }]);
    const written_at = await clock("20:00");
    await value(db, "public.save_purchase_order($1::date, $2::jsonb)", [NEXT, JSON.stringify({ lines: [{ product_id: beans, crates: 4, calculated: 1, written_at }] })]);
    const before = await order();
    expect(before.row).toMatchObject({ crates: 4, own: { calculated: 1, mine: 4 } });
    const counted_at = await clock("21:00");
    await submitEntry(db, "counts", 1, DAY, { context: "anytime", items: [{ id: crypto.randomUUID(), product_id: beans, units: 14, counted_at, answers: { far_off: "yes" } }] });

    const { seen, row, message } = await order();
    expect(row).toMatchObject({ crates: 4, unit: "unit", crateSize: 12, category: "Envasados", stockByShop: [14, null, null], own: { calculated: 0, mine: 4, cents: before.row!.own!.cents } });
    expect(row!.doubt).toBe("Ya no hace falta por el mínimo: Shop 1 tiene 14 uds; el mínimo es 6");
    expect(seen.order!.total).toEqual(before.seen.order!.total);
    expect(purchaseGroups(seen.rows, { list: "order", query: "" }).flatMap((g) => g.rows.map((r) => r.name))).toContain("Judías");
    expect(purchaseCsv(seen.rows, { view: seen })).toMatch(/Judías.*Ya no hace falta por el mínimo/);
    expect(message).toContain("• 4 cajas de Judías (calculado 0)");
    expect(message).toContain("Judías: pediste 4. Ya no hace falta por el mínimo: Shop 1 tiene 14 uds; el mínimo es 6.");

    // Without a minimum, and off sale: his number all the same.
    await db.query("select public.set_min_units($1, null)", [beans]);
    expect((await order()).row).toMatchObject({ crates: 4, own: { calculated: null, mine: 4 }, doubt: "No tiene mínimo: aquí no se calcula" });
    await db.query("update public.products set is_active = false where id = $1", [beans]);
    expect((await order()).row).toMatchObject({ crates: 4, doubt: "Está retirado de la venta" });
    // Nothing written, nothing on the list; and the switch hides them all, his number kept.
    await db.query("update public.feature_settings set enabled = false where key = 'packaged_goods'");
    expect((await order()).row).toBeUndefined();
    await db.query("update public.feature_settings set enabled = true where key = 'packaged_goods'");
    await value(db, "public.save_purchase_order($1::date, $2::jsonb)", [NEXT, JSON.stringify({ lines: [{ product_id: beans, crates: null, calculated: null, written_at: await clock("21:10") }] })]);
    expect((await order()).row).toBeUndefined();
  }, 120_000);
});

describe("2: a card or Bizum total that the tickets do not have", () => {
  let pear: string;
  beforeEach(async () => {
    await clock("08:00");
    pear = await stocked({ name: "Pera", crates: 30 }, [1, 2, 3]);
    await clock("12:00");
    await sell(1, kilos(pear, 100_000)); // 200,00 in cash, 100,00 by card
    await sell(1, kilos(pear, 50_000), "card");
  });
  const count = async (over: object, o: { actor?: "staff" | "owner"; shop?: number; unsent?: number } = {}) => {
    const counted_at = (await now()).toISOString();
    return submitEntry(db, "cash_count", o.shop ?? 1, DAY, { opening_float: 100, card_total: 100, bizum_total: null, bizum_by_tickets: true, float_left: 100, counted: 250, counted_at, ...over }, { actor: o.actor, unsent: o.unsent });
  };
  const typed = { card_total: 150 };
  const drawer = async (shop = 1) => (await loadDrawers(client(), DAY, [{ id: shop, counts: true }]))[0]!;
  const review = async () => {
    const view = await loadDayClose(client(), DAY, { now: await now(), openDay: true });
    return typedFigureItems(view.shops, view.drawer ?? []).map((i) => [plain(i.title), plain(i.reason)]);
  };
  const night = async () => {
    const switches = await loadFeatureOverrides(client());
    const head = await loadNight(client(), DAY, switches);
    const { text } = (await composeNight(client(), head, switches)).message!;
    return { head, text: plain(typeof text === "string" ? text : text("plain", "es")) };
  };
  const MAYBE = "Puede ser una tecla equivocada, una devolución en el datáfono o una venta en la balanza.";
  const SAID = `Tarjeta: apuntado 150,00 €, en los tickets 100,00 €. Así el cajón cuadra; sin eso faltan 50,00 €. ${MAYBE}`;

  it("is said to the owner everywhere, the drawer's sum stays as it is, and the shop sees nothing", async () => {
    await clock("21:00");
    await count(typed);
    const day = await drawer();
    expect([day.status, plain(typedSentence(typedDifference(day)!))]).toEqual(["ok", SAID]);
    expect(typedLines(day).map(plain)).toEqual(["A las 21:00 se apuntaron 150,00 € de tarjeta, y en los tickets hay 100,00 €."]);
    expect(await review()).toEqual([["Shop 1: la tarjeta no coincide con los tickets", SAID]]);
    const { head, text } = await night();
    expect(text.split(SAID)).toHaveLength(2);
    expect(text).toMatch(/Tienda 1 +300,00 € +(el dinero )?cuadra/);
    // Told once: the morning says nothing of it, unless it changes.
    const told = toldOf(head);
    expect(morningLines([{ night: head, told }], DAY, "es").lines).toEqual([]);
    await clock("21:10");
    await count({ card_total: 180 });
    expect(morningLines([{ night: (await night()).head, told }], DAY, "es").lines.map(plain).join()).toContain("apuntado 180,00 €");
    // Nothing of it in what a tablet gets.
    const answers = [await value(db, "public.till_snapshot(1::smallint)"), await value(db, "public.closing_info(1::smallint, $1::date)", [DAY]), await value(db, "(select jsonb_agg(result) from public.till_events)")];
    expect(JSON.stringify(answers)).not.toMatch(/tickets_card|card_tickets|bizum_tickets|by_owner/);
  }, 120_000);

  it("Bizum typed where the tickets have none; both keys mixed up; and an honest shortage is only that", async () => {
    await clock("21:00");
    await count({ bizum_total: 50, bizum_by_tickets: undefined });
    expect(plain(typedSentence(typedDifference(await drawer())!))).toBe(`Bizum: apuntado 50,00 €, en los tickets 0,00 €. Así el cajón cuadra; sin eso faltan 50,00 €. ${MAYBE}`);
    await clock("21:05");
    await count({ card_total: 60, bizum_total: 40, bizum_by_tickets: undefined, counted: 300 });
    expect(plain(typedSentence(typedDifference(await drawer())!))).toBe("Tarjeta: apuntado 60,00 €, en los tickets 100,00 €. Bizum: apuntado 40,00 €, en los tickets 0,00 €. El cajón sale igual de las dos maneras. " + MAYBE);
    await clock("21:10");
    await count({});
    expect([(await drawer()).status, typedDifference(await drawer())]).toEqual(["short", null]);
    // Within the drawer's own tolerance it is nothing.
    await clock("21:15");
    await count({ card_total: 101 });
    expect(typedDifference(await drawer())).toBeNull();
  }, 120_000);

  it("a card payment after the count, read with the total, is no difference", async () => {
    const counted_at = await clock("21:00");
    await clock("21:03");
    await sell(1, kilos(pear, 5_000), "card");
    const card_at = await clock("21:05");
    await count({ card_total: 110, counted: 300, counted_at, card_at });
    expect([(await drawer()).status, typedDifference(await drawer())]).toEqual(["ok", null]);
  }, 60_000);

  it("while tickets are on their way it is said so beside the drawer, and nowhere else", async () => {
    await clock("21:00");
    await count(typed, { unsent: 1 });
    const day = await drawer();
    expect(plain(typedSentence(typedDifference(day)!))).toBe("Tarjeta: apuntado 150,00 €, en los tickets 100,00 €. Puede que falten tickets por llegar: esto aún puede cambiar.");
    expect([typedLines(day), await review(), (await night()).text.includes("Tarjeta:")]).toEqual([[], [], false]);
    // The ticket comes: there was nothing.
    await recordSale(db, { shopId: 1, payment: "card", items: kilos(pear, 25_000), soldAt: await madridInstant(db, DAY, "20:30") });
    expect(typedDifference(await drawer())).toBeNull();
  }, 60_000);

  it("not after the owner's own count or correction; what the shop had typed stays in the list", async () => {
    await clock("21:00");
    const { event_id } = await count(typed);
    await clock("21:30");
    await count({ ...typed, corrects: event_id }, { actor: "owner" });
    const day = await drawer();
    expect([typedDifference(day), await review()]).toEqual([null, []]);
    expect(typedLines(day)).toHaveLength(1);
  }, 60_000);

  const scaleTotal = (shop: number, printed_total: number, unused = false) =>
    submitEntry(db, "scale_sales", shop, DAY, { day_from: DAY, answers: { mixed: "different_sales", skipped_day: "only_today" }, scales: [unused ? { scale_no: 1, unused: true } : { scale_no: 1, printed_total, was_reset: true }] }, { actor: "owner" });
  it.each([
    ["«Hoy no se usó»", 0, true, SAID],
    ["one cent", 0.01, false, `Tarjeta: apuntado 150,00 €, en los tickets 100,00 €. En la balanza se vendieron 0,01 €. Así el cajón cuadra; sin eso faltan al menos 49,99 €. ${MAYBE}`],
    ["ten euros", 10, false, `Tarjeta: apuntado 150,00 €, en los tickets 100,00 €. En la balanza se vendieron 10,00 €. Así el cajón cuadra; sin eso faltan al menos 40,00 €. ${MAYBE}`],
    ["49 euros, and what is left is within the tolerance", 49, false, null],
    ["fifty euros, that may all have been paid by card", 50, false, null],
  ])("the scale beside the tickets explains no more than it sold: %s", async (_, sold, unused, said) => {
    await clock("21:00");
    await scaleTotal(1, sold, unused);
    await count({ card_total: 150, bizum_total: 0, bizum_by_tickets: undefined, counted: 250 + sold });
    const d = typedDifference(await drawer());
    expect([(await drawer()).status, d && plain(typedSentence(d))]).toEqual(["ok", said]);
    expect((await review()).length).toBe(said === null ? 0 : 1);
  }, 60_000);

  describe("the opening money", () => {
    const before = async (float_left: number | null, more: object = {}, d = addDays(DAY, -1)) => {
      const counted_at = await clock("21:00", d);
      await submitEntry(db, "cash_count", 1, d, { opening_float: 100, card_total: 0, bizum_total: 0, float_left, counted: 100, counted_at, typed_takings: 0, ...more });
      await clock("21:00");
    };
    const OPENING = "Para abrir: apuntado 50,00 €, la noche anterior quedaron 100,00 €. Así el cajón cuadra; sin eso faltan 50,00 €. Puede que alguien sacara dinero sin apuntarlo, o que se apuntara después de contar.";
    it("typed lower than was left: told everywhere as the card is, and Resumen does not deny it", async () => {
      await before(100);
      await count({ opening_float: 50 });
      const day = await drawer();
      expect([day.status, plain(typedSentence(typedDifference(day)!))]).toEqual(["ok", OPENING]);
      expect(typedLines(day).map(plain)).toEqual(["A las 21:00 se apuntaron 50,00 € para abrir, y la noche anterior quedaron 100,00 €."]);
      expect(await review()).toEqual([["Shop 1: el dinero para abrir no es el que quedó", OPENING]]);
      expect((await night()).text.split(OPENING)).toHaveLength(2);
      await submitEntry(db, "day_finish", 1, DAY, {});
      const lines = async () => (await loadClosingLines(await now(), await loadFeatureOverrides(client()), (id) => `Tienda ${id}`))!.lines[0];
      expect(await lines()).toMatchObject({ text: expect.stringContaining("El dinero cuadra, pero hay algo que mirar."), warn: true });
      await clock("21:10");
      await count({ opening_float: 100, counted: 300 });
      expect([typedDifference(await drawer()), await review()]).toEqual([null, []]);
      expect(await lines()).toMatchObject({ text: expect.stringMatching(/El dinero cuadra\.$/), warn: false });
    }, 120_000);

    it("both at once add up, and while tickets are on their way the opening money alone is told", async () => {
      await before(100);
      await count({ opening_float: 70, card_total: 120 });
      expect(plain(typedSentence(typedDifference(await drawer())!))).toContain("Así el cajón cuadra; sin eso faltan 50,00 €.");
      expect((await review())[0][0]).toBe("Shop 1: el dinero para abrir no es el que quedó, y la tarjeta no coincide con los tickets");
      await clock("21:05");
      await count({ opening_float: 70, card_total: 120 }, { unsent: 1 });
      expect(await review()).toEqual([["Shop 1: el dinero para abrir no es el que quedó", "Para abrir: apuntado 70,00 €, la noche anterior quedaron 100,00 €. Puede que alguien sacara dinero sin apuntarlo, o que se apuntara después de contar."]]);
    }, 120_000);

    it("silent where the evening before says nothing, for what was noted since, within the tolerance, and for the owner's own figure", async () => {
      await clock("21:00");
      await count({ opening_float: 50 });
      expect(typedDifference(await drawer())).toBeNull(); // no evening before
      await before(null);
      await count({ opening_float: 50 });
      expect(typedDifference(await drawer())).toBeNull(); // nobody said what was left
      await before(99.5);
      await count({});
      expect(typedDifference(await drawer())).toBeNull();
      await before(100, {}, addDays(DAY, -1));
      await count({ opening_float: null, opening_filled: true });
      expect(typedDifference(await drawer())).toBeNull();
      await clock("21:10");
      await count({ opening_float: 50 }, { actor: "owner" });
      await clock("21:20");
      await count({ opening_float: 50, counted: 251 }); // counted again by the shop, with his figure
      expect(typedDifference(await drawer())).toBeNull();
    }, 120_000);

    it("money taken out on the days off since is known; the day it comes from is named", async () => {
      await db.query("insert into public.calendar_events (event_date, event_name, shops_closed) values ($1, 'Fiesta', true)", [addDays(DAY, -1)]);
      await before(100, {}, addDays(DAY, -2));
      await clock("10:00", addDays(DAY, -1));
      await submitEntry(db, "cash_movement", 1, addDays(DAY, -1), { direction: "out", reason: "supplier", amount: 30 });
      await clock("21:00");
      await count({ opening_float: 70, counted: 270 });
      expect(typedDifference(await drawer())).toBeNull();
      await count({ opening_float: 20 });
      expect(plain(typedSentence(typedDifference(await drawer())!))).toMatch(/^Para abrir: apuntado 20,00 €, el lunes 1 quedaron 70,00 €\./);
    }, 120_000);

    it("for a shop on its own scale, too", async () => {
      const counted_at = await clock("21:00", addDays(DAY, -1));
      await submitEntry(db, "cash_count", 3, addDays(DAY, -1), { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted: 100, counted_at });
      await clock("21:00");
      await scaleTotal(3, 300);
      await count({ opening_float: 50, card_total: 200, bizum_total: 0, bizum_by_tickets: undefined, counted: 150 }, { shop: 3 });
      expect(plain(typedSentence(typedDifference(await drawer(3))!))).toBe(OPENING);
    }, 60_000);
  });

  it("never for a shop on its own scale, alone or beside its tickets, nor where the money is not counted", async () => {
    await clock("21:00");
    const total = (shop: number) => submitEntry(db, "scale_sales", shop, DAY, { day_from: DAY, answers: { mixed: "different_sales", skipped_day: "only_today" }, scales: [{ scale_no: 1, printed_total: 300, was_reset: true }] }, { actor: "owner" });
    await total(3);
    await count({ card_total: 200, bizum_total: 0, bizum_by_tickets: undefined }, { shop: 3 });
    await total(1);
    await count({ card_total: 200, bizum_total: 0, bizum_by_tickets: undefined });
    for (const shop of [1, 3]) expect([typedDifference(await drawer(shop)), typedLines(await drawer(shop))]).toEqual([null, []]);
    expect(await review()).toEqual([]);
    await db.query("update public.feature_settings set enabled = false where key = 'cash_count'");
    expect((await night()).text).not.toContain("Tarjeta:");
  }, 60_000);
});

describe("3: a till tried for a minute in a shop that sells on its scale", () => {
  const flip = async (shop: number, on: boolean) => {
    const revision = await value<number>(db, "(select coalesce(max(id), 0) from public.feature_setting_changes)::int");
    await value(db, "public.set_feature_settings($1::jsonb, $2::bigint, 'owner')", [JSON.stringify([{ key: "till", shop_id: shop, enabled: on }]), revision]);
  };
  it("changes nothing once every article is typed in; without them the day is as unknown as before", async () => {
    await clock("08:00", addDays(DAY, -7));
    const pear = await stocked({ name: "Pera", crates: 30 }, [1, 2, 3]);
    const evening = async (d: string, products = true) => {
      await clock("21:00", d);
      const [standing] = await rows<{ id: string }>(db, "select id from public.scale_bookings where shop_id = 3 and replaced_at is null and day_to = $1", [d]);
      await submitEntry(db, "scale_sales", 3, d, { day_from: d, ...(standing ? { replaces: standing.id } : {}), answers: { repeat: "yes_today", much_higher: "yes", much_lower: "yes" }, scales: [{ scale_no: 1, printed_total: 20, was_reset: true, ...(products && { products: { articles: 1, amount: 20, rows: [{ product_id: pear, code: "1", grams: 10_000, amount: 20 }] } }) }] }, { actor: "owner" });
    };
    for (let k = 7; k >= 0; k -= 1) {
      const d = addDays(DAY, -k);
      await clock("11:00", d);
      for (const s of [1, 2]) await sell(s, kilos(pear, 10_000));
      if (k === 0) {
        await clock("12:00");
        await flip(3, true);
        await clock("12:01");
        await flip(3, false);
      }
      await evening(d);
    }
    const see = async () => {
      const at = new Date(await clock("22:00"));
      const view = await loadDayClose(client(), DAY, { now: at, openDay: true });
      const buy = await loadPurchase(client(), NEXT, at);
      return { part: view.shops.map((s) => s.partDay), stock: view.products[0].stock[2].closing, left: view.products[0].shops[2].closing, buy: buy.rows[0].stockByShop, text: dayVerdict(view, "22:00").text };
    };
    expect(await see()).toEqual({ part: [false, false, false], stock: true, left: 220_000, buy: [220_000, 220_000, 220_000], text: expect.stringMatching(/^Cuadra al gramo/) });
    await evening(DAY, false);
    expect(await see()).toMatchObject({ part: [false, false, true], stock: false, buy: [220_000, 220_000, null] });
    // A till that was off for the afternoon, with nothing typed in: as unknown as ever.
    await clock("13:00", NEXT);
    await sell(1, kilos(pear, 1_000));
    await flip(1, false);
    await clock("20:00", NEXT);
    await flip(1, true);
    expect((await rows<{ d: string }>(db, "select d::text from private.till_part_days(1::smallint, $1::date, $1::date, now()) d", [NEXT])).map((r) => r.d)).toEqual([NEXT]);
  }, 180_000);
});

describe("4: crates counted without a price, then «Empezar de cero», then priced", () => {
  const g = { name: "Pera", crates: 3 };
  const stock = (p: string) => value<number>(db, "(select grams::int from public.stock_levels where shop_id = 3 and product_id = $1)", [p]);
  const story = async (counted: boolean, between?: number) => {
    await clock("08:00", addDays(DAY, -1));
    const pear = await stocked({ ...g, crates: 2 }, [3]);
    const waiting = await ingest(g);
    await unload(db, waiting.invoice_line_id, 3, 3);
    const counted_at = await clock("21:00", addDays(DAY, -1));
    if (counted) await submitEntry(db, "counts", 3, addDays(DAY, -1), { context: "closing", items: [{ id: crypto.randomUUID(), product_id: pear, grams: 45_000, counted_at, answers: { far_off: "yes" } }] }, { actor: "owner" });
    await clock("08:00");
    await setTills(db, [3]);
    await value(db, "public.restart_shop_stock(3::smallint)");
    if (between !== undefined) await submitEntry(db, "counts", 3, DAY, { context: "anytime", items: [{ id: crypto.randomUUID(), product_id: pear, grams: between, counted_at: await clock("08:30"), answers: { far_off: "yes" } }] }, { actor: "owner" });
    await clock("09:00");
    await publish(waiting, g);
    return pear;
  };
  it.each([false, true])("they are stock (counted before: %s), and a count after the restart still has them in it", async (counted) => {
    const pear = await story(counted);
    expect(await stock(pear)).toBe(30_000);
  });

  it("a count between the restart and the price holds them, as always", async () => {
    await clock("08:00");
    const pear = await stocked({ ...g, crates: 2 }, [3]);
    const waiting = await ingest(g);
    await unload(db, waiting.invoice_line_id, 3, 3);
    await setTills(db, [3]);
    await clock("09:00");
    await value(db, "public.restart_shop_stock(3::smallint)");
    const counted_at = await clock("10:00");
    await submitEntry(db, "counts", 3, DAY, { context: "anytime", items: [{ id: crypto.randomUUID(), product_id: pear, grams: 30_000, counted_at, answers: { far_off: "yes" } }] }, { actor: "owner" });
    await clock("11:00");
    await publish(waiting, g);
    expect(await stock(pear)).toBe(30_000);
  });

  it("where it has happened already the crates are given back once, and not where a count has put it right", async () => {
    const last = migrationFiles().find((f) => f.includes("20270105000000"))!;
    const old = readSql("supabase/migrations/20261230000000_stock_rule.sql").replaceAll("\r\n", "\n");
    const at = old.indexOf("create or replace function private.inventory_ledger_posted(");
    await db.exec(old.slice(at, old.indexOf("\n$$;\n", at) + 5));
    const pear = await story(true);
    expect(await stock(pear)).toBe(0);
    await clock("12:00");
    for (let i = 0; i < 2; i += 1) {
      await db.exec(readSql(last));
      expect(await stock(pear)).toBe(30_000);
    }
    expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
    const view = await loadDayClose(client(), DAY, { now: await now(), openDay: true });
    expect(view.products[0].shops[2]).toMatchObject({ closing: 30_000, difference: 0 });
    // A count of 08:30 that only arrives now, from between the restart and the price, finds them in the record.
    await db.exec("begin");
    await submitEntry(db, "counts", 3, DAY, { context: "anytime", items: [{ id: crypto.randomUUID(), product_id: pear, grams: 29_000, counted_at: await madridInstant(db, DAY, "08:30"), answers: { far_off: "yes" } }] }, { actor: "owner" });
    expect(await stock(pear)).toBe(29_000);
    await db.exec("rollback");
    // A shop that counted afterwards is right as it is.
    await db.exec(old.slice(at, old.indexOf("\n$$;\n", at) + 5));
    await db.exec("alter table public.inventory_ledger disable trigger user; delete from public.inventory_ledger where note like 'Arreglo%'; alter table public.inventory_ledger enable trigger user; select private.rebuild_stock_levels()");
    await submitEntry(db, "counts", 3, DAY, { context: "anytime", items: [{ id: crypto.randomUUID(), product_id: pear, grams: 28_000, counted_at: (await now()).toISOString(), answers: { far_off: "yes" } }] }, { actor: "owner" });
    await db.exec(readSql(last));
    expect(await stock(pear)).toBe(28_000);
  }, 120_000);

  it("nor where somebody counted between the restart and the price", async () => {
    const last = migrationFiles().find((f) => f.includes("20270105000000"))!;
    const old = readSql("supabase/migrations/20261230000000_stock_rule.sql").replaceAll("\r\n", "\n");
    const at = old.indexOf("create or replace function private.inventory_ledger_posted(");
    await db.exec(old.slice(at, old.indexOf("\n$$;\n", at) + 5));
    const pear = await story(true, 30_000);
    expect(await stock(pear)).toBe(30_000);
    await db.exec(readSql(last));
    expect(await stock(pear)).toBe(30_000);
  }, 120_000);
});

it("a day with tickets and a scale's total without products is no day of Compra's average", async () => {
  await clock("08:00", addDays(DAY, -7));
  const pear = await stocked({ name: "Pera", crates: 60 }, [1]);
  const facts = async () => {
    const [shop] = shopFacts(await readAdvice(client(), NEXT, new Date(await clock("22:00"))));
    return [shop.soldDays, shop.openDays, shop.soldBefore.get(pear)];
  };
  for (let k = 6; k >= 0; k -= 1) {
    await clock("12:00", addDays(DAY, -k));
    await sell(1, kilos(pear, 5_000));
  }
  expect(await facts()).toEqual([7, 7, 35_000]);
  const total = (scale: object) => submitEntry(db, "scale_sales", 1, DAY, { day_from: DAY, answers: { mixed: "different_sales", skipped_day: "only_today", repeat: "yes_today" }, scales: [{ scale_no: 1, ...scale }] }, { actor: "owner" });
  await total({ unused: true });
  expect(await facts()).toEqual([7, 7, 35_000]);
  const [{ id }] = await rows<{ id: string }>(db, "select id from public.scale_bookings where shop_id = 1 and replaced_at is null");
  await submitEntry(db, "scale_sales", 1, DAY, { day_from: DAY, replaces: id, answers: { mixed: "different_sales", skipped_day: "only_today" }, scales: [{ scale_no: 1, printed_total: 80, was_reset: true }] }, { actor: "owner" });
  expect(await facts()).toEqual([6, 7, 30_000]);
}, 120_000);

describe("6: a switch hides, and does not change", () => {
  it("«Tu pedido» off: the same cases; «Qué queda» off: a count that cannot be right still warns", async () => {
    // Four Thursdays: bought on one of them only, which is no usual order.
    await clock("06:00", addDays(DAY, -8));
    const line = { supplier_name: "P", invoice_number: "U1", invoice_date: addDays(NEXT, -7), lines: [{ normalized_product_name: "Pera", category_bracket: "Fruta", crates_bought: 8, total_weight_grams: 80_000, cost_per_kg: 1, final_retail_price_per_kg: 2 }] };
    // The Thursdays before that there were apples and no pears.
    for (const [i, days] of [14, 21, 28].entries()) {
      const apples = { ...line, invoice_number: `V${i}`, invoice_date: addDays(NEXT, -days), lines: [{ ...line.lines[0], normalized_product_name: "Manzana" }] };
      const { lines: [bought] } = await value<{ lines: { invoice_line_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify(apples)]);
      await unload(db, bought.invoice_line_id, 2, 8);
      await publish(bought, { name: "Manzana", crates: 8 });
    }
    const [made] = (await value<{ lines: { invoice_line_id: string; product_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify(line)])).lines;
    await unload(db, made.invoice_line_id, 1, 8);
    await publish(made, { name: "Pera", crates: 8 });
    await clock("12:00");
    await sell(1, kilos(made.product_id, 5_000));
    const counted_at = await clock("21:00");
    await submitEntry(db, "counts", 1, DAY, { context: "closing", items: [{ id: crypto.randomUUID(), product_id: made.product_id, grams: 0, counted_at, answers: { far_off: "yes" } }] });
    const buy = async (off: string[]) => {
      const switches = [...(await loadFeatureOverrides(client())), ...off.map((key) => ({ key, shop_id: null, enabled: false }))];
      const view = await loadPurchase(client(), NEXT, new Date(await clock("22:00")), Promise.resolve(switches));
      return { cases: view.rows.map((r) => [r.name, r.crates, r.usualCrates]), odd: view.oddCounts?.map((o) => o.product) };
    };
    const all = await buy([]);
    expect(all.odd).toEqual(["Pera"]);
    expect(all.cases.map(([name]) => name)).not.toContain("Pera"); // one Thursday of four is no usual order
    for (const key of ["buy_order", "buy_budget", "shelf_count", "price_mismatch", "offers"]) expect([key, await buy([key])]).toEqual([key, all]);
  }, 120_000);
});

it("the day without tickets or counts has nothing typed", async () => {
  expect((await loadDrawers(client(), DAY, [{ id: 1, counts: true }]))[0]?.typed).toBeUndefined();
  expect(await value(db, "public.typed_against_tickets(1::smallint, $1::date, $1::date)", [DAY])).toEqual([]);
});
