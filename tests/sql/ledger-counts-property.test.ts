import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { createProduct, createTestDb, ingest, invoicePayload, publish, readSql, recordSale, rows, setNow, unload, value } from "./helpers";

/**
 * What was counted stands, as a property: whatever the order in which sales, waste, deliveries, transfers,
 * corrections and counts REACH the server, the stock is what you get by replaying what
 * HAPPENED in the order it happened, where a count sets the stock, a restart ("Empezar de cero") sets it to
 * nothing and anything else moves it. The model below knows nothing of ledgers, balancing rows or locks.
 *
 * The second half of this file breaks the trigger in ten ways and expects the property to notice each.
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

type Fact =
  | { kind: "move"; t: number; delta: number }
  | { kind: "count"; t: number; seq: number; quantity: number };

/** Replays the facts in the order they happened. A count at the same instant comes after the moves. */
function replay(facts: Iterable<Fact>): number {
  const sorted = [...facts].sort((a, b) => a.t - b.t || (a.kind === "move" ? 0 : a.seq + 1) - (b.kind === "move" ? 0 : b.seq + 1));
  return sorted.reduce((stock, f) => (f.kind === "count" ? f.quantity : stock + f.delta), 0);
}

const iso = (t: number) => new Date(t).toISOString();
const OPS = 70;
const HISTORIES = 30;
/** Counting, and the ledger's trigger as it is now. The second replaces a function of the first. */
const LEDGER = ["supabase/migrations/20261229000100_ledger_counts.sql", "supabase/migrations/20261230000000_stock_rule.sql", "supabase/migrations/20270105000000_between_features.sql"];

interface Product {
  id: string;
  name: string;
  unit: boolean;
}

const HOUR = 3_600_000;

async function run(db: PGlite, seed: number): Promise<{ late: number; voids: number; restarts: number }> {
  const r = prng(seed);
  const shops = [1, 2] as const;
  const products: Product[] = [];
  for (let i = 0; i < 2; i += 1) products.push({ id: await createProduct(db, { name: `P${seed}-${i}`, crateWeightGrams: 1000, pricePerKg: 2 }), name: `P${seed}-${i}`, unit: false });
  const cola = await createProduct(db, { name: `Cola ${seed}`, category: "Envasados", active: false });
  await db.query("update public.products set units_per_case = 12, unit_price = 1.5 where id = $1", [cola]);
  await db.query("update public.products set is_active = true where id = $1", [cola]);
  products.push({ id: cola, name: `Cola ${seed}`, unit: true });

  // The clock moves on with every operation. What is posted happened up to 40 hours before, on the hour, so that equal
  // times happen often. A restart is at half past: nothing else happens at that instant.
  let now = Date.parse("2026-11-10T08:00:00Z") + seed * 30 * 86_400_000;
  const restarted: Record<number, number> = { 1: 0, 2: 0 };
  const ago = () => now - r.int(0, 40) * HOUR;
  const facts = new Map<string, Map<string, Fact>>();
  const book = (shop: number, product: string) => {
    const key = `${shop}:${product}`;
    let m = facts.get(key);
    if (!m) facts.set(key, (m = new Map()));
    return m;
  };
  let seq = 0;
  let late = 0;
  let voids = 0;
  let restarts = 0;
  const waste: Array<{ id: string; shop: number; product: string }> = [];
  const counts: Array<{ id: string; shop: number; product: string }> = [];
  const drafts: Array<{ line: string; product: string; events: Array<{ id: string; shop: number; grams: number; t: number }> }> = [];

  for (let n = 0; n < OPS; n += 1) {
    now += r.int(1, 3) * HOUR;
    await setNow(db, iso(now));
    const shop = r.pick(shops);
    const product = r.pick(products);
    const amount = product.unit ? r.int(1, 9) : r.int(1, 4000);
    const t = ago();
    const op = r.int(0, 103);
    if (op < 28) {
      const id = randomUUID();
      const item = product.unit ? { product_id: product.id, units_sold: amount, unit_price: 1.5 } : { product_id: product.id, grams_sold: amount, price_per_kg: 2 };
      await recordSale(db, { shopId: shop, saleId: id, soldAt: iso(t), items: [item] });
      if (r.chance(0.2)) await recordSale(db, { shopId: shop, saleId: id, soldAt: iso(t), items: [item] }); // a retry
      book(shop, product.id).set(id, { kind: "move", t, delta: -amount });
    } else if (op < 45) {
      const id = randomUUID();
      const args = [id, shop, product.id, product.unit ? null : amount, product.unit ? amount : null, iso(t)];
      const sql = "public.record_spoilage(p_event_id => $1, p_shop_id => $2::smallint, p_product_id => $3, p_grams => $4::int, p_units => $5::int, p_happened_at => $6)";
      await value(db, sql, args);
      if (r.chance(0.2)) await value(db, sql, args);
      waste.push({ id, shop, product: product.id });
      book(shop, product.id).set(id, { kind: "move", t, delta: -amount });
    } else if (op < 55 && waste.length > 0) {
      const w = r.pick(waste);
      await value(db, "public.void_spoilage($1)", [w.id]);
      book(w.shop, w.product).delete(w.id);
      voids += 1;
    } else if (op < 63) {
      // Crates left at a shop now or days ago; the prices may be published much later.
      const p = products[r.int(0, 1)];
      const crates = r.int(1, 6);
      const res = await ingest(db, invoicePayload({ lines: [{ name: p.name, crates, grams: crates * 1000, cost: 1, price: 2 }] }));
      const line = res.lines[0].invoice_line_id;
      const draft = { line, product: p.id, events: [] as Array<{ id: string; shop: number; grams: number; t: number }> };
      let left = crates;
      for (const s of shops) {
        if (left === 0) break;
        const c = r.int(1, left);
        left -= c;
        const at = ago();
        const ev = await unload(db, line, s, c);
        await db.exec("set session_replication_role = replica");
        await db.query("update public.unloading_events set created_at = $2 where id = $1", [ev.unloading_event_id, iso(at)]);
        await db.exec("set session_replication_role = origin");
        draft.events.push({ id: ev.unloading_event_id, shop: s, grams: c * 1000, t: at });
      }
      drafts.push(draft);
    } else if (op < 72 && drafts.length > 0) {
      const [d] = drafts.splice(r.int(0, drafts.length - 1), 1);
      await publish(db, [{ invoice_line_id: d.line, final_retail_price_per_kg: 2 }]);
      // Crates priced after a restart are new stock whenever they were left there, counted before it or not.
      for (const e of d.events) book(e.shop, d.product).set(e.id, { kind: "move", t: Math.max(e.t, restarted[e.shop] + 1), delta: e.grams });
    } else if (op < 77) {
      const other = shop === 1 ? 2 : 1;
      const res = await value<{ transfer: { id: string } }>(db, "public.request_stock_transfer($1::smallint, $2::smallint, $3, 1)", [shop, other, product.id]);
      const done = await value<{ already_resolved: boolean }>(db, "public.approve_stock_transfer($1)", [res.transfer.id]);
      if (!done.already_resolved) {
        const moved = product.unit ? 12 : 1000;
        book(shop, product.id).set(`${res.transfer.id}-out`, { kind: "move", t: now, delta: -moved });
        book(other, product.id).set(`${res.transfer.id}-in`, { kind: "move", t: now, delta: moved });
      }
    } else if (op < 92) {
      const id = randomUUID();
      const quantity = r.chance(0.2) ? 0 : amount;
      const t = ago();
      const args = [id, shop, product.id, iso(t), product.unit ? null : quantity, product.unit ? quantity : null];
      const sql = "private.post_count($1, $1, $2::smallint, $3, $4, null, $5::bigint, $6::int, null, false)";
      await value(db, sql, args);
      if (r.chance(0.2)) await value(db, sql, args);
      counts.push({ id, shop, product: product.id });
      book(shop, product.id).set(id, { kind: "count", t, seq: (seq += 1), quantity });
      if ([...book(shop, product.id).values()].some((f) => f.t > t)) late += 1;
    } else if (op < 100 && counts.length > 0) {
      const c = r.pick(counts);
      await value(db, "private.void_count($1)", [c.id]);
      book(c.shop, c.product).delete(c.id);
      voids += 1;
    } else if (op >= 100) {
      restarted[shop] = now += HOUR / 2;
      await setNow(db, iso(now));
      await value(db, "public.restart_shop_stock($1::smallint)", [shop]);
      now += HOUR / 2;
      seq += 1;
      for (const p of products) book(shop, p.id).set(`restart-${n}`, { kind: "count", t: restarted[shop], seq, quantity: 0 });
      restarts += 1;
    }

    // After every single operation, not only at the end.
    const levels = await rows<{ key: string; q: number }>(
      db,
      "select shop_id || ':' || product_id as key, coalesce(sum(grams_delta), 0)::int + coalesce(sum(units_delta), 0)::int as q from public.inventory_ledger where product_id = any($1::uuid[]) group by 1",
      [products.map((p) => p.id)],
    );
    const stock = new Map(levels.map((l) => [l.key, l.q]));
    for (const [key, f] of facts) expect(stock.get(key) ?? 0, `seed ${seed}, op ${n}, ${key}`).toBe(replay(f.values()));
  }

  // I1: every count that was not undone still says what was counted. Crates priced since, after a later restart, are no part of it: they begin after that.
  const broken = await rows(
    db,
    `select c.id from public.stock_counts c
      where c.voided_at is null and c.product_id = any($1::uuid[])
        and coalesce(c.grams, c.units) <> (
          select coalesce(sum(l.grams_delta), 0) + coalesce(sum(l.units_delta), 0) from public.inventory_ledger l
            left join public.stock_counts k on l.movement_type = 'count' and k.id = l.reference_id
           where l.shop_id = c.shop_id and l.product_id = c.product_id
             and not (l.movement_type = 'unloading' and exists (select 1 from public.shop_stock_restarts r where r.shop_id = c.shop_id and r.restarted_at >= c.counted_at and r.restarted_at < l.created_at) and l.created_at > c.created_at)
             and (l.happened_at < c.counted_at or (l.happened_at = c.counted_at and (k.id is null or k.seq <= c.seq))))`,
    [products.map((p) => p.id)],
  );
  expect(broken, `seed ${seed}`).toEqual([]);
  return { late, voids, restarts };
}

describe("what was counted stands, in any order of arrival", () => {
  it("holds for random histories, checked after every operation", async () => {
    const db = await createTestDb({ clock: true });
    try {
      let late = 0;
      let voids = 0;
      let restarts = 0;
      for (let seed = 1; seed <= HISTORIES; seed += 1) {
        const res = await run(db, seed);
        late += res.late;
        voids += res.voids;
        restarts += res.restarts;
      }
      expect(await rows(db, "select * from private.stock_levels_check()")).toEqual([]);

      const balancing = await value<number>(db, "(select count(*)::int from public.inventory_ledger where movement_type = 'count' and corrects_id is not null)");
      // The histories do contain what they are meant to test.
      expect(balancing).toBeGreaterThan(100);
      expect(late).toBeGreaterThan(100);
      expect(voids).toBeGreaterThan(100);
      expect(restarts).toBeGreaterThan(50);
    } finally {
      await db.close();
    }
  });
});

/** Mistakes somebody could make in the trigger: what to look for in the migration, and what to put there. */
const BREAKS: Readonly<Record<string, readonly [string | RegExp, string]>> = {
  "nothing is balanced": [/  insert into public\.inventory_ledger\n    \(shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, note, happened_at, corrects_id\)\n  select n\.shop_id[\s\S]*?order by n\.id;/, "  perform 1;"],
  "a sale at the instant of a count is not in it": ["and x.counted_at >= n.happened_at", "and x.counted_at > n.happened_at"],
  "the last count balances, not the next one": ["order by x.counted_at, x.seq\n           limit 1)", "order by x.counted_at desc, x.seq desc\n           limit 1)"],
  "an undone count still balances": ["and x.voided_at is null\n             and x.counted_at >=", "and x.counted_at >="],
  "a count that arrives late ignores the counts after it": ["and (own.id is null or (x.counted_at, x.seq) > (own.counted_at, own.seq))", "and own.id is null"],
  "a count reads when rows were posted, not when they happened": ["and coalesce(l.happened_at, l.created_at) <= v_at", "and l.created_at <= v_at"],
  "a count from before a restart holds crates priced after it": ["r.restarted_at >= x.counted_at))", "r.restarted_at >= x.counted_at and false))"],
  "a restart takes nothing back": ["(n.movement_type in ('sale', 'spoilage') or own.id is not null or n.corrects_id is not null) and r.shop_id", "false and r.shop_id"],
  "a restart does not take back a late sale": ["(n.movement_type in ('sale', 'spoilage') or own.id is not null or n.corrects_id is not null) and r.shop_id", "(own.id is not null or n.corrects_id is not null) and r.shop_id"],
  "a restart takes back the counts and not the corrections": ["(n.movement_type in ('sale', 'spoilage') or own.id is not null or n.corrects_id is not null) and r.shop_id", "(n.corrects_id is null and (n.movement_type in ('sale', 'spoilage') or own.id is not null)) and r.shop_id"],
  "a restart balances although a count came first": ["order by f.at, f.id nulls last", "order by f.id nulls first, f.at"],
};

describe("the property notices a broken trigger", () => {
  it.each(Object.entries(BREAKS))("%s", { timeout: 120_000 }, async (_, [from, to]) => {
    // Broken where it was written last.
    const files = LEDGER.map((file) => readSql(file).replaceAll("\r\n", "\n"));
    const last = files.findLastIndex((sql) => sql.replace(from, () => to) !== sql);
    expect(last, "the migrations have changed: update what this looks for").toBeGreaterThanOrEqual(0);
    const db = await createTestDb({ clock: true });
    try {
      for (const [i, sql] of files.entries()) if (i >= last) await db.exec(i === last ? sql.replace(from, () => to) : sql);
      let noticed: unknown = null;
      for (let seed = 1; seed <= HISTORIES && noticed === null; seed += 1) noticed = await run(db, seed).then(() => null, (err: unknown) => err);
      // An assertion of run(), not a database error: the stock was wrong and nobody was told.
      expect(noticed).toMatchObject({ name: "AssertionError" });
    } finally {
      await db.close();
    }
  });
});
