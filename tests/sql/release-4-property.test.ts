import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { BuyingInputsSchema } from "@/lib/buying";
import { offerSaves, offerTotal, roundHalfUp, scaleAmountRange, toCents, trueCost, type Offer } from "@/lib/money";
import { ShopDaysSchema } from "@/lib/shop-day";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, migrationFiles, readSql, recordSale, rows, setNow, setOpeningDays, setTills, submitEntry, value } from "./helpers";

/**
 * Packaged goods and the products of a scale over random weeks, in a random order of arrival, against books that know
 * nothing of the database: what each ticket cost and is held against, the stock, the units of each day, the money and the
 * margin of a scale's evening. And drafts turned from kilos into cases and back. At the end, faults planted one at a time:
 * the same weeks notice each.
 */

function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)), pick: <T>(l: readonly T[]): T => l[Math.floor(next() * l.length)], chance: (p: number) => next() < p };
}

const HOUR = 3_600_000;
/** Something that moved the stock of a product in a shop, or set it. */
type Fact = { t: number; delta: number } | { t: number; seq: number; quantity: number };
const replay = (facts: readonly Fact[]) =>
  [...facts].sort((a, b) => a.t - b.t || ("seq" in a ? a.seq + 1 : 0) - ("seq" in b ? b.seq + 1 : 0)).reduce((stock, f) => ("seq" in f ? f.quantity : stock + f.delta), 0);
interface Price { t: number; unit: number; offer: Offer | null }
interface Goods { id: string; name: string; cost: number; unit: boolean; prices: Price[]; facts: Map<number, Map<string, Fact>> }
interface Row { goods: Goods | null; quantity: number; unit: boolean; amount: number }
interface Evening { id: string; rows: Row[]; noProduct: number; discounts: number }

/** The day is known product by product: at most a tenth of its money has none, rows nobody knows included. */
const isKnown = (e: Evening) => {
  const cents = (list: readonly Row[]) => list.reduce((a, x) => a + toCents(x.amount), 0);
  return 10 * (toCents(e.noProduct) + cents(e.rows.filter((x) => x.goods === null))) <= cents(e.rows) + toCents(e.noProduct) - toCents(e.discounts);
};
const seen = { blind: 0, tickets: 0, late: 0, differ: 0, ended: 0, switched: 0, bookings: 0, corrected: 0, voided: 0, counts: 0, unknown: 0 };

async function weeks(db: PGlite, seed: number): Promise<void> {
  const r = prng(seed);
  // In turn: the clocks go back, the year turns, the clocks go forward.
  const from = ["2026-10-20", "2026-12-28", "2027-03-22"][seed % 3];
  const at = async (day: string, minute: number) => Date.parse(await madridInstant(db, day, `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`));
  const clock = (t: number) => setNow(db, new Date(t).toISOString());
  const eur = (cents: number) => cents / 100;
  await clock(await at(from, 5 * 60));
  await db.exec("delete from public.feature_setting_changes where key = 'offers'; delete from public.feature_settings where key = 'offers'; delete from public.shop_stock_restarts; delete from public.scale_report_rows; delete from public.scale_reports; delete from public.scale_bookings");

  const goods: Goods[] = [];
  let seq = 0;
  let n = 0;
  const book = (g: Goods, shop: number) => g.facts.get(shop) ?? g.facts.set(shop, new Map()).get(shop)!;
  const now0 = await at(from, 5 * 60);
  for (const unit of [true, true, false]) {
    const name = `Semana ${seed} ${goods.length}`;
    const id = await createProduct(db, { name, category: unit ? "Envasados" : "Fruta", pricePerKg: 2, active: false });
    const price = r.int(80, 300);
    const cost = r.int(3000, 7000) / 10_000;
    await db.query(`update public.products set ${unit ? "units_per_case = 12, iva_percent = 21, unit_price = $2" : "current_retail_price_per_kg = $2"}, is_active = true where id = $1`, [id, eur(price)]);
    await db.query(
      `with i as (insert into public.invoices (source, status) values ('manual', 'published') returning id)
       insert into public.invoice_lines (invoice_id, product_id, crates_bought, ${unit ? "sold_by, units_per_case, cost_per_unit, final_unit_price, iva_percent" : "total_weight_grams, cost_per_kg, final_retail_price_per_kg, iva_percent"}, status, published_at)
       select i.id, $1, 10, ${unit ? "'unit', 12, $2::numeric, $3::numeric, 21" : "100000, $2::numeric, $3::numeric, 4"}, 'published', now() from i`,
      [id, cost, eur(price)],
    );
    goods.push({ id, name, cost: trueCost(cost, unit ? 21 : 4), unit, prices: [{ t: now0, unit: eur(price), offer: null }], facts: new Map() });
  }
  const units = goods.filter((g) => g.unit);
  const offersOn: { t: number; on: boolean }[] = [{ t: -Infinity, on: true }];
  const priceAt = (g: Goods, t: number): Price => g.prices.filter((p) => p.t <= t).at(-1)!;
  const listAt = (g: Goods, t: number): Price => ({ ...priceAt(g, t), offer: offersOn.filter((o) => o.t <= t).at(-1)!.on ? priceAt(g, t).offer : null });
  const sold = new Map<string, number>();
  const evenings = new Map<string, Evening>();
  let queue: { due: number; send: () => Promise<void> }[] = [];

  const bookEvening = async (day: string, made: number) => {
    const standing = evenings.get(day);
    const list: Row[] = goods.filter(() => r.chance(0.8)).map((g) => {
      const quantity = g.unit ? r.int(1, 30) : r.int(200, 9000);
      const price = listAt(g, made);
      const range = g.unit ? scaleAmountRange(quantity, price.unit, price.offer) : null;
      const amount = range ? eur(r.int(toCents(range.low), toCents(range.high))) : roundHalfUp((quantity * price.unit) / 1000, 2);
      return { goods: g, quantity, unit: g.unit, amount };
    });
    if (r.chance(0.3) || list.length === 0) {
      list.push({ goods: null, quantity: r.int(1, 500), unit: r.chance(0.5), amount: eur(r.int(10, r.chance(0.3) ? 3000 : 300)) });
      seen.unknown += 1;
    }
    const amount = eur(list.reduce((a, x) => a + toCents(x.amount), 0));
    const [noProduct, discounts] = [r.chance(0.3) ? eur(r.int(1, Math.max(1, Math.floor(toCents(amount) / 12)))) : 0, r.chance(0.3) ? eur(r.int(1, Math.ceil(toCents(amount) / 5))) : 0];
    const total = eur(toCents(amount) + toCents(noProduct) - toCents(discounts));
    const id = randomUUID();
    await submitEntry(db, "scale_sales", 3, day, {
      day_from: day,
      ...(standing ? { replaces: standing.id } : {}),
      answers: { skipped_day: "only_today", includes_previous: "only_today", much_higher: "yes", much_lower: "yes", repeat: "yes_today" },
      scales: [{ scale_no: 1, printed_total: total, was_reset: true, products: {
        articles: list.length, amount, grams: list.reduce((a, x) => a + (x.unit ? 0 : x.quantity), 0), ...(noProduct ? { no_product: noProduct } : {}), ...(discounts ? { discounts } : {}),
        rows: list.map((x, i) => ({ code: String(i + 1), ...(x.goods ? { product_id: x.goods.id } : {}), [x.unit ? "units" : "grams"]: x.quantity, amount: x.amount })),
      } }],
    }, { id, actor: "owner" }).catch((e: { message: string }) => expect(e.message, `seed ${seed}: a right paper of ${day}`).toBe("stored"));
    for (const g of goods) book(g, 3).delete(`scale ${day}`);
    const morning = await at(day, 6 * 60);
    for (const x of list) if (x.goods) book(x.goods, 3).set(`scale ${day}`, { t: morning, delta: -x.quantity });
    evenings.set(day, { id, rows: list, noProduct, discounts });
    seen.bookings += 1;
    if (standing) seen.corrected += 1;
  };

  for (let d = 0; d < 9; d += 1) {
    const day = addDays(from, d);
    for (const minute of Array.from({ length: 14 }, () => r.int(8 * 60, 20 * 60)).sort((a, b) => a - b)) {
      const now = (await at(day, minute)) + (n += 1);
      for (const q of queue.filter((x) => x.due <= now).sort((a, b) => a.due - b.due)) {
        await clock(q.due);
        await q.send();
      }
      queue = queue.filter((x) => x.due > now);
      await clock(now);
      const shop = r.int(1, 2);
      const g = r.pick(units);
      const op = r.int(0, 99);
      const later = async (send: () => Promise<void>) => (r.chance(0.35) ? void queue.push({ due: now + r.int(1, 40) * HOUR, send }) : send());
      if (op < 50) {
        // What this tablet shows: the list of now, or an older one it has not heard the end of.
        const price = listAt(g, Math.max(g.prices[0].t, now - (r.chance(0.3) ? r.int(1, 30) * HOUR : 0)));
        const quantity = r.int(1, 14);
        const sale = { product_id: g.id, units_sold: quantity, unit_price: price.unit, ...(price.offer ? { offer_units: price.offer.units, offer_price: price.offer.price } : {}) };
        const saleId = randomUUID();
        await later(async () => {
          const res = await recordSale(db, { shopId: shop, saleId, soldAt: new Date(now).toISOString(), items: [sale] });
          const charged = offerTotal(quantity, price.unit, price.offer);
          expect(res.total_amount, `seed ${seed}: charged`).toBe(charged);
          const list = listAt(g, now);
          const expected = offerTotal(quantity, list.unit, list.offer);
          expect(await value(db, "(select list_line_total::float8 from public.sale_items where sale_id = $1)", [saleId]), `seed ${seed}, ${new Date(now).toISOString()}: held against`).toBe(expected);
          if (r.chance(0.2)) expect((await recordSale(db, { shopId: shop, saleId, soldAt: new Date(now).toISOString(), items: [sale] })).duplicate).toBe(true);
          book(g, shop).set(saleId, { t: now, delta: -quantity });
          const key = `${shop} ${g.id} ${day}`;
          sold.set(key, (sold.get(key) ?? 0) + quantity);
          seen.tickets += 1;
          if (expected !== charged) seen.differ += 1;
          if (Number(await value(db, "extract(epoch from now() - $1::timestamptz)::float8", [new Date(now).toISOString()])) > 1) seen.late += 1;
        });
      } else if (op < 70) {
        const current = g.prices.at(-1)!;
        const direct = r.chance(0.6);
        let next: Price;
        if (direct) {
          const offerUnits = r.int(2, 5);
          const offer: Offer | null = r.chance(0.7) ? { units: offerUnits, price: eur(Math.max(1, Math.floor(offerUnits * toCents(current.unit) * (0.5 + r.int(0, 49) / 100)))) } : null;
          next = { t: now, unit: current.unit, offer };
          await value(db, "public.set_product_price($1, $2::jsonb)", [g.id, JSON.stringify({ offer })]);
        } else {
          // With a delivery: 2 cases to Shop 1.
          const unit = eur(r.int(60, 300));
          const { lines } = await value<{ lines: { invoice_line_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify({ supplier_name: "Demo", lines: [{ normalized_product_name: g.name, category_bracket: "Envasados", crates_bought: 2, units_per_case: 12, line_amount: 12 }] })]);
          await db.query("select public.record_unloading_event($1, 1::smallint, 2, null, null)", [lines[0].invoice_line_id]);
          await value(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify([{ invoice_line_id: lines[0].invoice_line_id, markup_percent: 35, is_promo: false, final_unit_price: unit }])]);
          book(g, 1).set(lines[0].invoice_line_id, { t: now, delta: 24 });
          g.cost = trueCost(0.5, 21);
          const kept = current.offer !== null && offerSaves(unit, current.offer) ? current.offer : null;
          if (current.offer && !kept) seen.ended += 1;
          next = { t: now, unit, offer: kept };
        }
        g.prices.push(next);
        expect(await rows(db, "select unit_price::float8 as unit, offer_units as n, offer_price::float8 as x from public.products where id = $1", [g.id])).toEqual([{ unit: next.unit, n: next.offer?.units ?? null, x: next.offer?.price ?? null }]);
      } else if (op < 75) {
        const on = !offersOn.at(-1)!.on;
        await db.query("select public.set_feature_settings($1::jsonb, coalesce((select max(id) from public.feature_setting_changes), 0)::int, 'owner')", [JSON.stringify([{ key: "offers", shop_id: null, enabled: on }])]);
        offersOn.push({ t: now, on });
        seen.switched += 1;
      } else if (op < 85) {
        const where = r.int(1, 3);
        const id = randomUUID();
        const quantity = r.int(0, 60);
        await later(async () => {
          await submitEntry(db, "counts", where, day, { context: "anytime", items: [{ id, product_id: g.id, counted_at: new Date(now).toISOString(), units: quantity }] }, { at: new Date(now).toISOString() });
          book(g, where).set(id, { t: now, seq: (seq += 1), quantity });
          seen.counts += 1;
        });
      } else if (op < 93) {
        const id = randomUUID();
        const quantity = r.int(1, 5);
        await later(async () => {
          await submitEntry(db, "waste", shop, day, { product_id: g.id, units: quantity, entry: "units" }, { at: new Date(now).toISOString(), id });
          book(g, shop).set(id, { t: now, delta: -quantity });
        });
      } else if (evenings.size > 0) {
        const [past, evening] = r.pick([...evenings]);
        if (r.chance(0.5)) await bookEvening(past, await at(past, 21 * 60 + 30));
        else {
          await value(db, "public.void_scale_booking($1)", [evening.id]);
          for (const x of goods) book(x, 3).delete(`scale ${past}`);
          evenings.delete(past);
          seen.voided += 1;
        }
      }
    }
    const night = await at(day, 21 * 60 + 30);
    for (const q of queue.filter((x) => x.due <= night).sort((a, b) => a.due - b.due)) {
      await clock(q.due);
      await q.send();
    }
    queue = queue.filter((x) => x.due > night);
    await clock(night);
    if (r.chance(0.8)) await bookEvening(day, night);

    // The books, every night.
    const where = `seed ${seed}, ${day}`;
    const stock = await rows<{ shop: number; id: string; q: number }>(db, "select shop_id as shop, product_id as id, coalesce(grams, units)::int as q from public.stock_levels where product_id = any($1::uuid[])", [goods.map((g) => g.id)]);
    for (const g of goods) for (const shop of [1, 2, 3]) expect(stock.find((s) => s.shop === shop && s.id === g.id)?.q ?? 0, `${where}: stock of ${g.name} in ${shop}`).toBe(replay([...book(g, shop).values()]));
    const days = ShopDaysSchema.parse(await value(db, "public.shop_day_sales($1, $2)", [from, day])).filter((x) => x.shop_id === 3);
    for (const x of days) {
      const evening = evenings.get(x.day);
      const cents = (list: readonly Row[]) => list.reduce((a, y) => a + toCents(y.amount), 0);
      if (evening && !isKnown(evening)) seen.blind += 1;
      expect([x.day, x.state, x.revenue], where).toEqual(evening ? [x.day, isKnown(evening) ? "detail" : "total", eur(cents(evening.rows) + toCents(evening.noProduct) - toCents(evening.discounts))] : [x.day, "missing", null]);
      if (evening && isKnown(evening) && evening.rows.every((y) => y.goods === null || !y.goods.unit)) {
        const known = evening.rows.filter((y) => y.goods !== null);
        const margin = known.reduce((a, y) => a + y.amount - (y.goods!.cost * y.quantity) / 1000, 0) - evening.discounts;
        if (known.length > 0) expect(x.margin, where).toBeCloseTo(margin, 6);
      }
    }
    const buying = BuyingInputsSchema.parse(await value(db, "public.buying_inputs($1)", [addDays(day, 1)]));
    const expected = new Map<string, number>();
    const detail = new Set(buying.detail_days.map((x) => `${x.shop_id} ${x.day}`));
    for (const [key, q] of sold) if (detail.has(`${key.split(" ")[0]} ${key.split(" ")[2]}`)) expected.set(key, q);
    for (const [past, evening] of evenings) if (isKnown(evening)) for (const x of evening.rows) if (x.goods?.unit) expected.set(`3 ${x.goods.id} ${past}`, x.quantity);
    const said = new Map(buying.units_days.filter((u) => units.some((g) => g.id === u.product_id)).map((u) => [`${u.shop_id} ${u.product_id} ${u.day}`, u.units]));
    expect(Object.fromEntries([...said].sort()), where).toEqual(Object.fromEntries([...expected].sort()));
  }
  expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);
}

/** Drafts of a few names, read as kilos or as cases, turned, published. The money of a line never changes. */
async function drafts(db: PGlite, seed: number): Promise<void> {
  const r = prng(seed * 101);
  const names = [`Té ${seed}`, `Pan ${seed}`, `Lata ${seed}`];
  const money = new Map<string, number>();
  const refusals = new Set<string>();
  const attempt = async <T>(p: Promise<T>): Promise<T | null> => p.catch((e: { message: string }) => (refusals.add(e.message), null));
  for (let step = 0; step < 40; step += 1) {
    const name = r.pick(names);
    const crates = r.int(1, 9);
    const cents = r.int(500, 20_000);
    const op = r.int(0, 99);
    const open = await rows<{ id: string; sold_by: string; crates: number }>(db, "select l.id, l.sold_by, l.crates_bought as crates from public.invoice_lines l join public.products p on p.id = l.product_id where l.status = 'draft' and p.name = any($1) order by l.created_at, l.id", [names]);
    if (op < 35) {
      const kilos = r.chance(0.5);
      const grams = crates * r.int(500, 9000);
      const cost = roundHalfUp((cents * 10) / grams, 4);
      const { lines } = await value<{ lines: { invoice_line_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [JSON.stringify({ supplier_name: "Demo", lines: [{
        normalized_product_name: r.chance(0.3) ? ` ${name.toUpperCase()} ` : name, category_bracket: r.pick(["Fruta", "Otros", "Envasados"]), crates_bought: crates, iva_percent: r.pick([null, 10, 21]),
        ...(kilos ? { total_weight_grams: grams, cost_per_kg: cost, final_retail_price_per_kg: 2 } : { line_amount: cents / 100, units_per_case: r.pick([null, 6, 12]) }),
      }] })]);
      money.set(lines[0].invoice_line_id, kilos ? Math.round((grams * cost) / 10) : cents);
      await db.query("select public.record_unloading_event($1, $2::smallint, 1, null, null)", [lines[0].invoice_line_id, r.int(1, 3)]);
    } else if (op < 45) {
      const made = await attempt(value<{ invoice_line_id: string }>(db, "public.create_manual_item($1::jsonb)", [JSON.stringify({
        product_name: name, markup_percent: 35, is_promo: false, crates_by_shop: { 1: 1 }, iva_percent: 10,
        ...(r.chance(0.5) ? { sold_by: "unit", units_per_case: 6, cost_per_case: cents / 100, final_unit_price: 3, offer_units: 2, offer_price: r.pick([5, 6]) } : { category_bracket: "Otros", total_weight_grams: 5000, cost_per_kg: 2, final_retail_price_per_kg: 4 }),
      })]));
      if (made) money.set(made.invoice_line_id, await value<number>(db, "(select round(100 * coalesce(line_amount, total_weight_grams * cost_per_kg / 1000))::int from public.invoice_lines where id = $1)", [made.invoice_line_id]));
    } else if (op < 80 && open.length > 0) {
      const line = r.pick(open);
      const unit = r.chance(0.5);
      // Another draft of the product never stands in its way.
      const refused = await value(db, "public.set_draft_sold_by($1, $2, $3, $4)", [line.id, unit ? "unit" : "weight", unit ? r.pick([null, 6, 12]) : null, unit ? null : line.crates * r.int(500, 9000)]).then(() => "PRODUCT_UNIT_FIXED", (e: { message: string }) => e.message);
      expect(["PRODUCT_UNIT_FIXED", "INVALID_PAYLOAD"], `seed ${seed}, step ${step}: turned`).toContain(refused);
    } else if (open.length > 0) {
      const line = r.pick(open);
      const unit = line.sold_by === "unit";
      const [left] = await rows<{ shop: number; q: number; id: string }>(db, "select e.shop_id as shop, l.product_id as id, coalesce((select coalesce(s.units, s.grams) from public.stock_levels s where s.shop_id = e.shop_id and s.product_id = l.product_id), 0)::int as q from public.unloading_events e join public.invoice_lines l on l.id = e.invoice_line_id where l.id = $1", [line.id]);
      const res = await attempt(value<{ published: unknown[] }>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify([{ invoice_line_id: line.id, markup_percent: 35, is_promo: false, iva_percent: 21, ...(unit ? { final_unit_price: r.pick([2, 2.5, 3]), units_per_case: r.pick([6, 12]) } : { final_retail_price_per_kg: 3 }) }])]));
      if (res && res.published.length > 0) {
        const [after] = await rows<{ gained: number; case_size: number }>(db, "select (coalesce(s.units, s.grams) - $2)::int as gained, coalesce(l.units_per_case, l.total_weight_grams / l.crates_bought)::int as case_size from public.invoice_lines l join public.stock_levels s on s.product_id = l.product_id and s.shop_id = $3 where l.id = $1", [line.id, left.q, left.shop]);
        expect(Math.abs(after.gained - after.case_size), `seed ${seed}, step ${step}: what a case put in`).toBeLessThanOrEqual(1);
      }
    }
    const at = `seed ${seed}, step ${step}`;
    expect(await rows(db, "select p.name from public.products p where (p.sold_by = 'unit') <> (p.category_bracket = 'Envasados') or (p.offer_price is not null and p.offer_price >= p.offer_units * p.unit_price)"), at).toEqual([]);
    expect(await rows(db, "select p.name, p.sold_by, l.sold_by as line from public.invoice_lines l join public.products p on p.id = l.product_id where l.sold_by <> p.sold_by"), at).toEqual([]);
    expect(await rows(db, `select p.name from public.products p
         left join lateral (select x.* from public.product_prices x where x.product_id = p.id order by x.id desc limit 1) x on true
        where p.is_active and (nullif(p.current_retail_price_per_kg, 0), p.unit_price, p.offer_units, p.offer_price) is distinct from (x.price_per_kg, x.unit_price, x.offer_units, x.offer_price)`), at).toEqual([]);
    for (const { id, cents: now, room } of await rows<{ id: string; cents: number; room: number }>(db, "select id, (100 * coalesce(line_amount, total_weight_grams * cost_per_kg / 1000))::float8 as cents, (1 + coalesce(total_weight_grams, 0) * 0.000005)::float8 as room from public.invoice_lines where id = any($1::uuid[])", [[...money.keys()]])) {
      // A cost per kilo has four decimals: that is all the money that may move, a cent each way it goes.
      expect(Math.abs(now - money.get(id)!), `${at}: money of ${id}`).toBeLessThanOrEqual(room + 4);
    }
  }
  expect([...refusals].filter((c) => !["PRODUCT_UNIT_FIXED", "PRODUCT_UNIT_IN_DRAFT", "INVALID_PAYLOAD"].includes(c)), `seed ${seed}`).toEqual([]);
}

async function world(): Promise<PGlite> {
  const db = await createTestDb({ clock: true });
  await setNow(db, "2026-10-01T06:00:00Z");
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, "2026-01-01");
  // Every day opens: holidays are another test's.
  await db.exec("delete from public.calendar_events");
  return db;
}

describe("in any order of arrival", () => {
  it("tickets, offers, stock, the units of a day and a scale's evenings are what the books say", { timeout: 600_000 }, async () => {
    const db = await world();
    try {
      for (let seed = 1; seed <= 9; seed += 1) await weeks(db, seed);
      expect(seen.tickets).toBeGreaterThan(300);
      expect(seen.late).toBeGreaterThan(80);
      expect(seen.differ).toBeGreaterThan(20);
      for (const what of ["ended", "switched", "corrected", "voided", "unknown", "blind"] as const) expect([what, seen[what] > 5]).toEqual([what, true]);
    } finally {
      await db.close();
    }
  });

  it("a draft turned from kilos into cases and back keeps its money, and what is published fits its product", { timeout: 300_000 }, async () => {
    const db = await world();
    try {
      for (let seed = 1; seed <= 12; seed += 1) await drafts(db, seed);
      expect(await value(db, "(select count(*)::int from public.invoice_lines where status = 'published')")).toBeGreaterThan(30);
    } finally {
      await db.close();
    }
  });
});

/** Faults somebody could make: where to look in the migrations, and what to put there. */
const FAULTS: Readonly<Record<string, readonly [(db: PGlite, seed: number) => Promise<void>, string, string]>> = {
  "a ticket is held against the offer of now": [weeks, "v_then := private.unit_price_then(new.product_id, new.created_at);", "v_then := private.unit_price_then(new.product_id, now());"],
  "offers switched off still count": [weeks, "if v_price.offer_units is not null and not private.shop_switch_on('offers', null, p_at, true) then", "if false then"],
  "an offer that saves nothing goes on": [drafts, "select coalesce(p_offer_price < p_offer_units * p_unit_price, false)", "select coalesce(p_offer_price <= p_offer_units * p_unit_price, false)"],
  "a corrected booking leaves its old rows in the stock": [weeks, "where id = v_old.id;\n    perform private.unpost_scale_rows(v_old.id);", "where id = v_old.id;"],
  "a booking taken back leaves its rows": [weeks, "  perform private.unpost_scale_rows(v_booking.id);\n", ""],
  "a scale's sales are of the evening, after the counts": [weeks, "'sale', w.id, 'Balanza', private.start_of_business(v_to)", "'sale', w.id, 'Balanza', v_day_end - interval '1 minute'"],
  "rows nobody knows make a day known": [weeks, "+ (select coalesce(sum(w.amount), 0) from public.scale_report_rows w where w.report_id = v_report_id and w.product_id is null)", ""],
  "discounts are not taken off": [weeks, "- coalesce(v_returns, 0) - coalesce(v_discounts, 0));", "- coalesce(v_returns, 0));"],
  "units of a day are dated by when they arrived": [weeks, "from private.sale_lines(p_day - 15, least(p_day - 1, v_today)) l", "from (select q.shop_id, private.madrid_day(q.received_at) as day, i.product_id, i.units_sold as units from public.sales q join public.sale_items i on i.sale_id = q.id) l"],
  "the units of the scale are left out": [weeks, "where l.units is not null and l.product_id is not null\n", "where l.units is not null and l.product_id is not null and l.source = 'till'\n"],
  "the other drafts of a product stay behind": [drafts, "where l.id = p_invoice_line_id or (v_product.sold_by <> p_sold_by and l.product_id = v_product_id and l.status = 'draft' and l.sold_by <> p_sold_by)", "where l.id = p_invoice_line_id"],
  "a turned line is worked out from its weight in crates": [drafts, "v_cost := round(v_amount * 1000 / v_weight, 4);", "v_cost := round(v_amount * 1000 / v_crate, 4);"],
};

describe("the same weeks notice a planted fault", () => {
  it.each(Object.entries(FAULTS))("%s", { timeout: 300_000 }, async (_, [run, from, to]) => {
    const files = migrationFiles().map((file) => readSql(file).replaceAll("\r\n", "\n"));
    const last = files.findLastIndex((sql) => sql.includes(from));
    expect(last, "the migrations have changed: update what this looks for").toBeGreaterThanOrEqual(0);
    const db = await world();
    try {
      await db.exec(files[last].replace(from, () => to));
      let noticed: unknown = null;
      for (let seed = 1; seed <= 9 && noticed === null; seed += 1) noticed = await run(db, seed).then(() => null, (err: unknown) => err);
      // An assertion of the books, not a database error: it was wrong and nobody was told.
      expect(noticed).toMatchObject({ name: "AssertionError" });
    } finally {
      await db.close();
    }
  });
});
