import { closingDayAt } from "@/lib/closing/closing-day";
import { randomUUID } from "node:crypto";
import { addDays, madridToday } from "@/lib/time";

/**
 * Everything that writes the stock ledger, as one call each, and what must be true afterwards.
 * tests/pg/locking.test.ts runs them against each other on a real server;
 * tests/sql/ledger-actors.test.ts runs them one after another in PGlite, so a mistake in a call
 * shows on every machine and not only in CI.
 */

export interface Connection {
  query<T extends Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export async function call<T = unknown>(db: Connection, expression: string, params: unknown[] = []): Promise<T> {
  return (await db.query<{ r: T }>(`select ${expression} as r`, params)).rows[0].r;
}

/** Minutes ago, as a tablet writes it. */
export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export const sale = (db: Connection, shop: number, product: string, grams: number, at: string, id: string = randomUUID()) =>
  call(db, "public.record_sale($1::smallint, 'cash', $2::jsonb, $3::uuid, $4::timestamptz)", [shop, JSON.stringify([{ product_id: product, grams_sold: grams, price_per_kg: 2 }]), id, at]);

export const waste = (db: Connection, shop: number, product: string, grams: number, at: string, id: string = randomUUID()) =>
  call(db, "public.record_spoilage(p_event_id => $1::uuid, p_shop_id => $2::smallint, p_product_id => $3::uuid, p_grams => $4::int, p_happened_at => $5::timestamptz)", [id, shop, product, grams, at]);

export const voidWaste = (db: Connection, id: string) => call(db, "public.void_spoilage($1::uuid)", [id]);

export const count = (db: Connection, shop: number, product: string, grams: number, at: string, id: string = randomUUID()) =>
  call(db, "private.post_count($1::uuid, $1::uuid, $2::smallint, $3::uuid, $4::timestamptz, null, $5::bigint, null, null, false)", [id, shop, product, at, grams]);

export const voidCount = (db: Connection, id: string) => call(db, "private.void_count($1::uuid)", [id]);

/** Takes several counts back together, whatever their shops. */
export const voidCounts = (db: Connection, ids: readonly string[]) => call(db, "public.void_stock_counts($1::uuid[])", [ids]);

/** A shop's day, so many days ago. It ends at 06:00: before that, "today" of an entry is still the evening before. */
export const daysAgo = (n: number) => addDays(closingDayAt(new Date()), -n);

/** One entry of a tablet's queue, made now. */
export const entry = (db: Connection, kind: string, shop: number, day: string, payload: object, actor: "staff" | "owner" = "owner", id: string = randomUUID()) =>
  call<{ event_id: string; duplicate: boolean; result: Record<string, unknown> }>(db, "public.submit_till_event($1::jsonb)", [
    JSON.stringify({ event_id: id, kind, shop_id: shop, day, occurred_at: ago(0), actor, payload }),
  ]);

/** The total of a shop's one scale on an evening, with every question answered but "replace" and "not_reset". */
export const bookTotal = (db: Connection, shop: number, day: string, printed_total: number, o: { cleared?: boolean; deducts?: boolean; replaces?: string } = {}) =>
  entry(db, "scale_sales", shop, day, {
    day_from: day,
    scales: [{ scale_no: 1, printed_total, was_reset: o.cleared ?? true, ...(o.deducts === undefined ? {} : { deducts: o.deducts }) }],
    ...(o.replaces ? { replaces: o.replaces } : {}),
    answers: { skipped_day: "only_today", includes_previous: "only_today", much_higher: "yes", much_lower: "yes", repeat: "yes_today", scale_missing: "gone", mixed: "different_sales", later_total: "includes_this" },
  });
export const voidTotal = (db: Connection, id: string) => call(db, "public.void_scale_booking($1::uuid)", [id]);

/** "No abrió". */
export const notOpened = (db: Connection, shop: number, day: string) => call(db, "public.mark_shop_not_opened($1::smallint, $2::date, true)", [shop, day]);

/** A tablet's poll with the closing of its shop. */
export const till = (db: Connection, shop: number) => call<{ closing: object | null }>(db, "public.till_snapshot($1::smallint)", [shop]);

/** "Empezar de cero": every product of the shop to nothing, now. */
export const restart = (db: Connection, shop: number) => call(db, "public.restart_shop_stock($1::smallint)", [shop]);

export const poll = (db: Connection) => call<{ max_ledger_id: number }>(db, "public.inventory_snapshot()");

/** One shop's half of a transfer, as a statement of its own. */
export const move = (db: Connection, shop: number, product: string, grams: number) =>
  db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) values ($1, $2, $3, ($4)::public.movement_type, gen_random_uuid())", [shop, product, grams, grams < 0 ? "transfer_out" : "transfer_in"]);

export const lockShops = (db: Connection, shops: number[]) => db.query("select private.lock_shop_stock($1::smallint[])", [shops]);

export async function product(db: Connection, name: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "insert into public.products (name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active) values ($1, 'Fruta', 10000, 2, true) returning id",
    [name],
  );
  return rows[0].id;
}

/** A line of one crate of 10 kg per shop in `shops`, left there two days ago in that order and not priced yet. */
export async function delivery(db: Connection, productId: string, shops: readonly number[]): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `with i as (insert into public.invoices (source) values ('manual') returning id)
     insert into public.invoice_lines (invoice_id, product_id, crates_bought, total_weight_grams, cost_per_kg, final_retail_price_per_kg)
     select i.id, $1::uuid, $2::int, $2::int * 10000, 1, 2 from i returning id`,
    [productId, shops.length],
  );
  // Directly, because record_unloading_event dates it now, which is after the counts of these tests.
  await db.query(
    `insert into public.unloading_events (invoice_line_id, shop_id, confirmed_crates, created_at)
     select $1::uuid, s, 1, now() - interval '2 days' + n * interval '1 second' from unnest($2::smallint[]) with ordinality as t (s, n)`,
    [rows[0].id, shops],
  );
  return rows[0].id;
}

export const publish = (db: Connection, lines: readonly string[]) =>
  call<{ published: unknown[] }>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify(lines.map((id) => ({ invoice_line_id: id, markup_percent: 35, final_retail_price_per_kg: 2, is_promo: false })))]);

/** The owner writes one line of today's order, so many minutes ago. */
export const writeLine = (db: Connection, productId: string, crates: number | null, minutes: number) =>
  call<{ lines: { product_id: string; crates: number }[] }>(db, "public.save_purchase_order($1::date, $2::jsonb)", [madridToday(), JSON.stringify({ lines: [{ product_id: productId, crates, written_at: ago(minutes) }] })]);

/** "Ya están puestos" in Shop 3. */
export const pricesSet = (db: Connection, productId: string, price: number) => entry(db, "prices_set", 3, daysAgo(0), { prices: [{ product_id: productId, price_per_kg: price }] });
export const changePrice = (db: Connection, productId: string, price: number) => call(db, "public.set_product_price($1::uuid, $2::jsonb)", [productId, JSON.stringify({ price_per_kg: price })]);
export const priceList = async (db: Connection) => (await call<{ closing: { prices: { product_id: string }[] } }>(db, "public.till_snapshot(3::smallint)")).closing.prices.map((p) => p.product_id);

/** A drawer counted now, with an answer about the tablets that do not answer. */
export const drawer = (db: Connection, shop: number, others_used?: boolean, id: string = randomUUID()) =>
  entry(db, "cash_count", shop, daysAgo(0), { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted: 100, counted_at: ago(0), ...(others_used === undefined ? {} : { others_used }) }, "staff", id);
export const answerSilent = (db: Connection, count: string, answer: "used" | "unused") => call<{ status: string; missing: string[] }>(db, "public.answer_silent_tablet($1::uuid, $2)", [count, answer]);
/** A tablet that sold something here an hour ago and has said nothing since. */
export async function silentTablet(db: Connection, shop: number, productId: string): Promise<void> {
  await db.query("insert into public.till_devices (shop_id, device_id, seen_at) values ($1, 'B', now() - interval '50 minutes')", [shop]);
  await call(db, "public.record_sale($1::smallint, 'cash', $2::jsonb, gen_random_uuid(), now() - interval '1 hour', 'B')", [shop, JSON.stringify([{ product_id: productId, grams_sold: 1000, price_per_kg: 2 }])]);
}

/** A payment out of the drawer: it takes no lock of the stock. */
export const paidOut = (db: Connection, shop: number, amount: number) => entry(db, "cash_movement", shop, daysAgo(0), { direction: "out", reason: "supplier", amount }, "staff");
/** What is written of today's drawer, oldest first, and what it comes to now. */
export const verdicts = async (db: Connection, shop: number) => ({
  written: (await db.query<{ v: string }>("select status || ' ' || coalesce(difference, 0) as v from public.cash_verdicts where shop_id = $1 and day = $2::date order by id", [shop, daysAgo(0)])).rows.map((r) => r.v),
  now: await call<string>(db, "(select (r ->> 'status') || ' ' || coalesce((r ->> 'difference')::numeric(12, 2), 0) from private.cash_result($1::smallint, $2::date) r)", [shop, daysAgo(0)]),
});

export async function requestTransfer(db: Connection, from: number, to: number, productId: string): Promise<string> {
  return (await call<{ transfer: { id: string } }>(db, "public.request_stock_transfer($1::smallint, $2::smallint, $3::uuid, 1)", [from, to, productId])).transfer.id;
}
export const approveTransfer = (db: Connection, id: string) => call(db, "public.approve_stock_transfer($1::uuid)", [id]);

/**
 * Every count that stands says what was counted (but for crates priced after a later restart, which begin after that), the kept stock is the sum of the ledger, every total of a scale that
 * stands has its money, its products have left the stock once (and those of one that does not stand not at all), and no
 * day with one is marked as "no abrió". A product is sold by unit exactly if it is "Envasados", and so are its lines.
 */
export async function broken(db: Connection): Promise<unknown[]> {
  const counts = await db.query(
    `select 'count' as what, c.id::text as id from public.stock_counts c
      where c.voided_at is null
        and coalesce(c.grams, c.units) <> (
          select coalesce(sum(l.grams_delta), 0) + coalesce(sum(l.units_delta), 0)
            from public.inventory_ledger l
            left join public.stock_counts k on l.movement_type = 'count' and k.id = l.reference_id
           where l.shop_id = c.shop_id and l.product_id = c.product_id
             and (l.happened_at < c.counted_at or (l.happened_at = c.counted_at and (k.id is null or k.seq <= c.seq))))
        and not (exists (select 1 from public.shop_stock_restarts r where r.shop_id = c.shop_id and r.restarted_at >= c.counted_at)
                 and exists (select 1 from public.inventory_ledger u where u.shop_id = c.shop_id and u.product_id = c.product_id and u.movement_type = 'unloading'
                                and u.happened_at <= c.counted_at and not exists (select 1 from public.inventory_ledger b where b.corrects_id = u.id)))`,
  );
  const levels = await db.query("select 'level' as what, shop_id, product_id from private.stock_levels_check()");
  const totals = await db.query(
    `select 'total' as what, b.shop_id, b.day_to::text as day from public.scale_bookings b join public.scale_reports r on r.booking_id = b.id and not r.unused
      where b.replaced_at is null and coalesce(private.report_takings(b.shop_id, r.scale_no, r.printed_total, r.deducts_day), -1) < 0
     union all
     select 'mark', d.shop_id, d.day::text from public.shop_closed_days d join public.scale_bookings b on b.shop_id = d.shop_id and b.replaced_at is null and d.day in (b.day_from, b.day_to)`,
  );
  const products = await db.query(
    `select 'scale row' as what, w.id::text as id from public.scale_report_rows w join public.scale_reports r on r.id = w.report_id join public.scale_bookings b on b.id = r.booking_id
      where coalesce((select sum(coalesce(l.grams_delta, l.units_delta)) from public.inventory_ledger l where l.movement_type = 'sale' and l.reference_id = w.id), 0)
            <> case when b.replaced_at is null and w.product_id is not null then -coalesce(w.grams, w.units) else 0 end
     union all
     select 'kind', p.id::text from public.products p where (p.sold_by = 'unit') <> (p.category_bracket = 'Envasados')
     union all
     select 'stock kind', s.product_id::text from public.stock_levels s join public.products p on p.id = s.product_id where (p.sold_by = 'unit') <> (s.units is not null)
     union all
     select 'published kind', l.id::text from public.invoice_lines l join public.products p on p.id = l.product_id where l.status = 'published' and l.sold_by <> p.sold_by`,
  );
  return [...counts.rows, ...levels.rows, ...totals.rows, ...products.rows];
}

/** What the stock of a product in a shop is made of, by who wrote it. takenBack: rows that undo another one. */
export async function parts(db: Connection, shop: number, productId: string) {
  const { rows } = await db.query<{ delivered: number; counted: number; takenBack: number; sold: number; stock: number }>(
    `select coalesce(sum(grams_delta) filter (where movement_type = 'unloading'), 0)::int as delivered,
            coalesce(sum(grams_delta) filter (where movement_type = 'count' and corrects_id is null), 0)::int as counted,
            coalesce(sum(grams_delta) filter (where corrects_id is not null), 0)::int as "takenBack",
            coalesce(sum(grams_delta) filter (where movement_type = 'sale' and corrects_id is null), 0)::int as sold,
            coalesce(sum(grams_delta), 0)::int as stock
       from public.inventory_ledger where shop_id = $1 and product_id = $2`,
    [shop, productId],
  );
  return rows[0];
}

/**
 * The message of a failed case: every row that was written, with its transaction, when it happened and when its
 * transaction began, then the counts and the restarts of the shop. A row's id is given before its writer waits.
 */
export async function story(db: Connection, shop: number, productId: string): Promise<string> {
  const { rows } = await db.query<{ line: string }>(
    `select x.line from (
       select 1 as part, l.id::numeric as n,
              format('row %s, transaction %s: %s %s g, happened %s, transaction began %s%s%s', l.id, l.xmin, l.movement_type, l.grams_delta,
                     to_char(l.happened_at, 'DD HH24:MI:SS.US'), to_char(l.created_at, 'DD HH24:MI:SS.US'), ', takes back row ' || l.corrects_id, ' (' || l.note || ')') as line
         from public.inventory_ledger l where l.shop_id = $1 and l.product_id = $2
       union all
       select 2, c.seq, format('count of %s g at %s, transaction began %s', c.grams, to_char(c.counted_at, 'DD HH24:MI:SS.US'), to_char(c.created_at, 'DD HH24:MI:SS.US'))
         from public.stock_counts c where c.shop_id = $1 and c.product_id = $2
       union all
       select 3, 0, format('restart of shop %s at %s', r.shop_id, to_char(r.restarted_at, 'DD HH24:MI:SS.US'))
         from public.shop_stock_restarts r where r.shop_id = $1) x
     order by x.part, x.n`,
    [shop, productId],
  );
  return `\n${rows.map((r) => r.line).join("\n")}\n`;
}

/**
 * Every case starts in shops nobody has restarted or closed yet: a restart holds for its whole shop, also for goods that
 * come later, and so does an evening's total for the ones around it. Products are new in each case.
 */
export async function cleanShops(db: Connection): Promise<void> {
  for (const table of ["cash_verdicts", "scale_prices_set", "purchase_order_lines", "purchase_orders", "till_devices", "shop_stock_restarts", "shop_closed_days", "scale_codes", "scale_report_rows", "scale_reports", "scale_bookings", "shop_closings", "cash_counts", "cash_movements", "till_events"]) await db.query(`delete from public.${table}`);
}

export async function stock(db: Connection, shop: number, productId: string): Promise<number> {
  return (await db.query<{ g: number }>("select coalesce(sum(grams_delta), 0)::int as g from public.inventory_ledger where shop_id = $1 and product_id = $2", [shop, productId])).rows[0].g;
}

/** A line of `crates` crates of a product nobody has published, by weight, not left anywhere yet. */
export async function weighedDraft(db: Connection, name: string, crates = 2): Promise<{ line: string; product: string }> {
  const { lines } = await call<{ lines: { invoice_line_id: string; product_id: string }[] }>(db, "public.ingest_parsed_invoice($1::jsonb)", [
    JSON.stringify({ supplier_name: "Demo", lines: [{ normalized_product_name: name, category_bracket: "Otros", crates_bought: crates, total_weight_grams: crates * 10_000, cost_per_kg: 1, final_retail_price_per_kg: 2, iva_percent: 21, iva_printed: 21 }] }),
  ]);
  return { line: lines[0].invoice_line_id, product: lines[0].product_id };
}
/** "Se vende por unidades" on a draft. */
export const byUnit = (db: Connection, line: string, units = 12) => call<{ changed: string[] }>(db, "public.set_draft_sold_by($1::uuid, 'unit', $2::int)", [line, units]);
export const publishUnits = (db: Connection, line: string) => call<{ published: unknown[]; skipped: unknown[] }>(db, "public.publish_invoice_lines($1::jsonb)", [JSON.stringify([{ invoice_line_id: line, markup_percent: 35, final_unit_price: 1.5, is_promo: false, offer_units: 2, offer_price: 2.8 }])]);
export const minimum = (db: Connection, productId: string, units: number | null) => call(db, "public.set_min_units($1::uuid, $2::int)", [productId, units]);

/** The products of a scale's evening, typed by the owner: 1.00 EUR for each 500 g. */
export const bookProducts = (db: Connection, shop: number, day: string, list: readonly [product: string, grams: number][], replaces?: string) => {
  const rows = list.map(([product_id, grams]) => ({ product_id, grams, amount: grams / 500 }));
  const amount = rows.reduce((sum, r) => sum + r.amount, 0);
  return entry(db, "scale_sales", shop, day, {
    day_from: day, ...(replaces ? { replaces } : {}),
    scales: [{ scale_no: 1, printed_total: amount, was_reset: true, products: { articles: rows.length, grams: rows.reduce((sum, r) => sum + r.grams, 0), amount, rows } }],
    answers: { mixed: "different_sales", skipped_day: "only_today", includes_previous: "only_today", much_higher: "yes", much_lower: "yes", repeat: "yes_today", later_total: "only_its_own", scale_missing: "gone" },
  });
};
