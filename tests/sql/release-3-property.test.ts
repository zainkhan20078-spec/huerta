import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { BuyingInputsSchema } from "@/lib/buying";
import { addDays, madridToday } from "@/lib/time";
import { createProduct, createTestDb, ingest, invoicePayload, madridInstant, publish, recordSale, setNow, setOpeningDays, setTills, submitEntry, unload, value } from "./helpers";

/**
 * Weeks of three shops in a random order of arrival, against models that know nothing of ledgers: what was counted stands,
 * what left the shelf between two counts, the days of stock_history, and one answer from half past nine at night to the
 * market. And the list of prices for the scale, against a model that looks at every minute.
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

type Kind = "sale" | "waste" | "unloading" | "transfer";
type Fact = { shop: number; t: number; late?: boolean } & ({ kind: Kind; delta: number } | { kind: "count"; id: string; seq: number; quantity: number; day: string; closing: boolean } | { kind: "restart"; seq: number });
const HOUR = 3_600_000;
const SUNDAY = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() === 0;

/** Counts and restarts set the stock, everything else moves it, in the order it happened. */
function replay(facts: readonly Fact[]): number {
  const order = (f: Fact) => ("seq" in f ? f.seq + 1 : 0);
  return [...facts].sort((a, b) => a.t - b.t || order(a) - order(b)).reduce((stock, f) => (f.kind === "count" ? f.quantity : f.kind === "restart" ? 0 : stock + f.delta), 0);
}

/** used, received... between the latest count and the oldest one 7 to 28 opening days before it. */
function estimate(facts: readonly Fact[], market: string, closed: (day: string) => boolean) {
  const restart = Math.max(-Infinity, ...facts.filter((f) => f.kind === "restart").map((f) => f.t));
  const counts = facts.flatMap((f) => (f.kind === "count" && !f.late && f.day < market && f.t > restart ? [f] : [])).sort((a, b) => a.t - b.t || a.seq - b.seq);
  const last = counts.at(-1);
  if (!last) return null;
  const between = (from: string, to: string) => {
    let n = 0;
    for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (!closed(d)) n += 1;
    return n;
  };
  const latest = last.quantity;
  const closings = counts.filter((c) => c.closing);
  const end = closings.at(-1);
  if (!end) return { last: latest };
  const range = closings.filter((c) => c.t < end.t && between(c.day, end.day) >= 7 && between(c.day, end.day) <= 28);
  if (range.length === 0) return { last: latest };
  const day = range.map((c) => c.day).sort()[0];
  const first = range.filter((c) => c.day === day).at(-1)!;
  const sum = (kind: Kind) => facts.reduce((a, f) => (f.kind === kind && f.t > first.t && f.t <= end.t ? a + f.delta : a), 0);
  return { last: latest, days: between(first.day, end.day), first: first.quantity, received: sum("unloading"), transfers: sum("transfer"), waste: -sum("waste"), used: first.quantity + sum("unloading") + sum("transfer") + sum("waste") - end.quantity };
}

async function weeks(db: PGlite, seed: number, seen: Record<string, number>): Promise<void> {
  const r = prng(seed);
  const from = addDays("2026-10-12", seed * 45);
  const id = await createProduct(db, { name: `Propiedad ${seed}`, crateWeightGrams: 5000, pricePerKg: 2 });
  const at = async (day: string, minute: number) => Date.parse(await madridInstant(db, day, `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`));
  let facts: Fact[] = [];
  let seq = 0;
  let waiting: { line: string; facts: Fact[] }[] = [];
  const unpriced: Fact[] = [];
  const holidays = new Set((await value<string[]>(db, "(select coalesce(jsonb_agg(event_date::text), '[]'::jsonb) from public.calendar_events where shops_closed)")));
  const closed = (day: string) => SUNDAY(day) || holidays.has(day);
  // What was made earlier and reaches the server later, in any order.
  let queue: { due: number; send: () => Promise<void> }[] = [];
  const restartedAt = new Map<number, number>();

  for (let n = 0; n < 24; n += 1) {
    const day = addDays(from, n);
    if (closed(day)) continue;
    const arrive = async (now: number) => {
      const due = queue.filter((q) => q.due <= now);
      queue = queue.filter((q) => q.due > now);
      for (const q of due) await q.send();
    };
    const minutes = Array.from({ length: 6 }, () => r.int(8 * 60, 20 * 60)).sort((a, b) => a - b);
    for (const [i, minute] of minutes.entries()) {
      const now = (await at(day, minute)) + i * 1000;
      await setNow(db, new Date(now).toISOString());
      await arrive(now);
      await setNow(db, new Date(now).toISOString());
      const shop = r.int(1, 3);
      const op = r.int(0, 99);
      const grams = r.int(100, 3000);
      const delay = r.chance(0.3) ? r.int(1, 60) * HOUR : 0;
      const queued = (send: () => Promise<void>) => (delay > 0 ? void queue.push({ due: now + delay, send }) : send());
      const made = new Date(now).toISOString();
      if (op < 40 && shop < 3) {
        await queued(async () => {
          await recordSale(db, { shopId: shop, soldAt: made, items: [{ product_id: id, grams_sold: grams, price_per_kg: 2 }] });
          facts.push({ shop, t: now, kind: "sale", delta: -grams });
        });
      } else if (op < 60) {
        await queued(async () => {
          const event = randomUUID();
          await submitEntry(db, "waste", shop, day, { product_id: id, entry: "typed", grams }, { at: made, id: event });
          const fact: Fact = { shop, t: now, kind: "waste", delta: -grams };
          facts.push(fact);
          if (r.chance(0.3)) {
            await value(db, "public.void_spoilage($1)", [event]);
            facts = facts.filter((f) => f !== fact);
          }
        });
      } else if (op < 80) {
        const crates = r.int(1, 6);
        const { lines } = await ingest(db, invoicePayload({ date: day, lines: [{ name: `Propiedad ${seed}`, crates, grams: crates * 5000, cost: 1, price: 2 }] }));
        await unload(db, lines[0].invoice_line_id, shop, crates);
        const draft = { line: lines[0].invoice_line_id, facts: [{ shop, t: now, kind: "unloading", delta: crates * 5000 } as Fact] };
        if (r.chance(0.6)) {
          await publish(db, [{ invoice_line_id: draft.line, final_retail_price_per_kg: 2 }]);
          facts.push(...draft.facts);
        } else waiting.push(draft);
      } else if (op < 88 && waiting.length > 0) {
        const [draft] = waiting.splice(r.int(0, waiting.length - 1), 1);
        await publish(db, [{ invoice_line_id: draft.line, final_retail_price_per_kg: 2 }]);
        facts.push(...draft.facts);
      } else if (op < 91) {
        // At another hour: it says what is there, and gives no use per day.
        const item = randomUUID();
        await submitEntry(db, "counts", shop, day, { context: "anytime", items: [{ id: item, product_id: id, counted_at: made, grams }] }, { at: made });
        facts.push({ shop, t: now, kind: "count", id: item, seq: (seq += 1), quantity: grams, day, closing: false });
      } else if (op < 97) {
        const to = (shop % 3) + 1;
        const { transfer } = await value<{ transfer: { id: string } }>(db, "public.request_stock_transfer($1::smallint, $2::smallint, $3, 1)", [shop, to, id]);
        const ok = await value<unknown>(db, "public.approve_stock_transfer($1)", [transfer.id]).then(() => true, () => false);
        if (ok) facts.push({ shop, t: now, kind: "transfer", delta: -5000 }, { shop: to, t: now, kind: "transfer", delta: 5000 });
      } else if (n > 2 && r.chance(0.5)) {
        await value(db, "public.restart_shop_stock($1::smallint)", [shop]);
        facts.push({ shop, t: now, kind: "restart", seq: (seq += 1) });
        restartedAt.set(shop, now);
        // Crates left before it and priced after it are new stock by the released rule: not in these weeks.
        // They stay without a price, and wait.
        unpriced.push(...waiting.filter((w) => w.facts[0].shop === shop).flatMap((w) => w.facts));
        waiting = waiting.filter((w) => w.facts[0].shop !== shop);
        seen.restarts += 1;
      }
    }
    // The evening: counts of today, sometimes twice, some after midnight, some days or weeks on their way.
    for (const shop of [1, 2, 3]) {
      if (!r.chance(0.6)) continue;
      const minute = r.chance(0.2) ? 24 * 60 + r.int(5, 90) : r.int(20 * 60 + 30, 21 * 60 + 20);
      const t = (await at(minute >= 1440 ? addDays(day, 1) : day, minute % 1440)) + shop;
      for (let k = r.chance(0.2) ? 2 : 1; k > 0; k -= 1) {
        const when = t + (2 - k) * 60_000;
        const quantity = r.chance(0.15) ? 0 : r.int(1, 20) * 1250;
        const send = async () => {
          const item = randomUUID();
          await submitEntry(db, "counts", shop, day, { context: "closing", items: [{ id: item, product_id: id, counted_at: new Date(when).toISOString(), grams: quantity }] }, { at: new Date(when).toISOString() });
          const now = Date.parse(await value<string>(db, "to_char(now() at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')"));
          const fact: Fact = { shop, t: when, kind: "count", id: item, seq: (seq += 1), quantity, day, closing: true, late: now - when > 7 * 24 * HOUR };
          facts.push(fact);
          if (fact.late) seen.late += 1;
          if (r.chance(0.12)) {
            await value(db, "public.void_stock_counts(array[$1::uuid])", [item]);
            facts = facts.filter((f) => f !== fact);
            seen.undone += 1;
          }
        };
        if (r.chance(0.2)) queue.push({ due: when + r.pick([10, 40, 200]) * HOUR, send });
        else queue.push({ due: when, send });
      }
      if (shop === 3 && r.chance(0.7)) queue.push({ due: t + 60_000, send: () => submitEntry(db, "day_finish", 3, day, {}, { at: new Date(t + 60_000).toISOString() }).then(() => undefined) });
    }
    let market = addDays(day, 1);
    while (closed(market)) market = addDays(market, 1);
    // What is still to come of the night has come by 02:00; from then on nothing happens.
    const night = await at(addDays(day, 1), 120);
    const closing = await at(day, 21 * 60 + 45);
    const come = async (until: number) => {
      const due = queue.filter((x) => x.due <= until).sort((a, b) => a.due - b.due);
      queue = queue.filter((q) => q.due > until);
      for (const q of due) {
        await setNow(db, new Date(q.due).toISOString());
        await q.send();
      }
      return due.length;
    };
    await come(closing);
    const answers = [];
    await setNow(db, new Date(closing).toISOString());
    const evening = BuyingInputsSchema.parse(await value(db, "public.buying_inputs($1)", [market]));
    // Where nothing more came in the night, the evening before said it too.
    if ((await come(night)) === 0) {
      answers.push(evening);
      seen.evenings += 1;
    }
    for (const [d, minute] of [[addDays(day, 1), 121], [market, 4 * 60 + 30], [market, 5 * 60 + 10], [market, 6 * 60 + 10]] as const) {
      const now = await at(d, minute);
      await setNow(db, new Date(now).toISOString());
      answers.push(BuyingInputsSchema.parse(await value(db, "public.buying_inputs($1)", [market])));
    }
    for (const [i, a] of answers.entries()) expect(a, `seed ${seed}, ${day}: answer ${i} of the night`).toEqual(answers[0]);

    for (const shop of [1, 2, 3]) {
      const where = `seed ${seed}, ${day}, shop ${shop}`;
      const mine = facts.filter((f) => f.shop === shop);
      const row = answers[0].shops.find((s) => s.shop_id === shop && s.product_id === id);
      expect(row?.quantity ?? 0, where).toBe(replay(mine));
      // Crates without a price are on the shelf, and count as received.
      const all = [...mine, ...waiting.flatMap((w) => w.facts).filter((f) => f.shop === shop)];
      const model = estimate(all, market, closed);
      expect(row?.counted ?? null, where).toBe(model?.last ?? null);
      const behind = mine.flatMap((f) => (f.kind === "count" || f.kind === "restart" ? [f] : [])).sort((a, b) => a.t - b.t || a.seq - b.seq).at(-1);
      if (behind?.kind === "count" && behind.late) expect(row?.basis, where).toBe("none");
      // Crates without a price: those left since the last count. After a restart all of them.
      const crates = [...waiting.flatMap((w) => w.facts), ...unpriced].filter((f) => f.shop === shop && !(behind?.kind === "count" && f.t <= behind.t));
      expect(answers[0].waiting.filter((w) => w.shop_id === shop && w.product_id === id).map((w) => w.quantity), where).toEqual(crates.length > 0 ? [crates.reduce((a, f) => a + ("delta" in f ? f.delta : 0), 0)] : []);
      const said = answers[0].counts.find((c) => c.shop_id === shop && c.product_id === id);
      if (model?.days === undefined) expect(said, where).toBeUndefined();
      else {
        expect(said, where).toMatchObject({ days: model.days, first_quantity: model.first, received: model.received, transfers: model.transfers, waste: model.waste, used: model.used });
        seen.estimates += 1;
      }
      // The days of stock_history lead from its opening to the stock of now, with every sale on its day.
      const today = market;
      const h = await value<{ opening: { shop_id: number; product_id: string; grams: number }[]; days: { shop_id: number; product_id: string; day: string; net_grams: number; sold_grams: number }[] }>(db, "public.stock_history($1, $2)", [addDays(today, -14), today]);
      const own = <T extends { shop_id: number; product_id: string }>(list: T[]) => list.filter((x) => x.shop_id === shop && x.product_id === id);
      expect(own(h.opening).reduce((a, o) => a + o.grams, 0) + own(h.days).reduce((a, d) => a + d.net_grams, 0), where).toBe(replay(mine));
      const soldOn = (d: string) => mine.reduce((a, f) => (f.kind === "sale" && madridToday(new Date(f.t)) === d ? a - f.delta : a), 0);
      for (const d of own(h.days)) expect(d.sold_grams, `${where}: sold on ${d.day}`).toBe(soldOn(d.day));
    }
  }
}

describe("in any order of arrival", () => {
  it("counts stand, what left the shelf is what the facts say, and the night has one answer", { timeout: 600_000 }, async () => {
    const db = await createTestDb({ clock: true });
    try {
      await setNow(db, "2026-10-01T06:00:00Z");
      for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, [1, 2, 3, 4, 5, 6], "2026-01-01");
      await setTills(db, [1, 2]);
      const seen = { restarts: 0, late: 0, undone: 0, estimates: 0, evenings: 0 };
      for (let seed = 1; seed <= 8; seed += 1) {
        await weeks(db, seed, seen);
        // The next weeks are their own: a restart holds for its shop.
        await db.exec("delete from public.shop_stock_restarts");
      }
      expect(await value(db, "(select count(*)::int from private.stock_levels_check())")).toBe(0);
      expect(seen.restarts).toBeGreaterThan(5);
      expect(seen.late).toBeGreaterThan(3);
      expect(seen.undone).toBeGreaterThan(10);
      expect(seen.estimates).toBeGreaterThan(100);
      expect(seen.evenings).toBeGreaterThan(40);
    } finally {
      await db.close();
    }
  });

  it("a price is on the list exactly while the scale may show another one", { timeout: 300_000 }, async () => {
    const db = await createTestDb({ clock: true });
    try {
      await setNow(db, "2026-10-01T06:00:00Z");
      for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, [0, 1, 2, 3, 4, 5, 6], "2026-01-01");
      let listed = 0;
      let clean = 0;
      for (let seed = 1; seed <= 25; seed += 1) {
        const r = prng(seed);
        const base = Date.parse("2026-10-05T06:00:00Z") + seed * 20 * 24 * HOUR;
        await setNow(db, new Date(base).toISOString());
        await db.exec("delete from public.scale_prices_set; update public.products set is_active = false");
        const id = await createProduct(db, { name: `Precio ${seed}`, pricePerKg: 1 });
        // [when, price], and what the shop said: [when, price], known to the server from `arrives` on.
        const prices: [number, number][] = [[base, 1]];
        const said: { t: number; price: number; arrives: number }[] = [{ t: base + HOUR, price: 1, arrives: base + HOUR }];
        const submit = (s: { t: number; price: number }) => submitEntry(db, "prices_set", 3, madridToday(new Date(s.t)), { prices: [{ product_id: id, price_per_kg: s.price }] }, { at: new Date(s.t).toISOString() });
        await setNow(db, new Date(base + HOUR).toISOString());
        await submit(said[0]);
        for (let t = base + 2 * HOUR; t < base + 80 * HOUR; t += r.int(1, 4) * HOUR) {
          await setNow(db, new Date(t).toISOString());
          if (r.chance(0.5)) {
            const price = r.int(1, 3);
            await value(db, "public.set_product_price($1, $2::jsonb)", [id, JSON.stringify({ price_per_kg: price })]);
            if (price !== prices.at(-1)![1]) prices.push([t, price]);
          } else {
            // From a tablet that may have an old list, made up to a day ago.
            const s = { t: t - (r.chance(0.3) ? r.int(1, 20) * HOUR + 60_000 : 0), price: r.chance(0.7) ? prices.at(-1)![1] : r.int(1, 3), arrives: t };
            if (s.t > base) {
              said.push(s);
              await submit(s);
            }
          }
          const last = said.reduce((a, b) => (b.t >= a.t ? b : a));
          const inForce = prices.filter(([from], i) => (prices[i + 1]?.[0] ?? Infinity) > last.t && from <= t);
          const other = inForce.find(([, price]) => price !== last.price);
          const { closing } = await value<{ closing: { prices: { since: string; old_price_per_kg: number }[] } }>(db, "public.till_snapshot(3::smallint)");
          expect(closing.prices.map((p) => [Date.parse(p.since), Number(p.old_price_per_kg)]), `seed ${seed}, ${new Date(t).toISOString()}`).toEqual(other ? [[other[0], last.price]] : []);
          if (other) listed += 1;
          else clean += 1;
        }
      }
      expect(listed).toBeGreaterThan(200);
      expect(clean).toBeGreaterThan(100);
    } finally {
      await db.close();
    }
  });
});
