import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TillEventAnswerSchema, TillEventRequestSchema } from "@/lib/closing/events";
import { wasteQuestion } from "@/lib/closing/questions";
import { InventorySnapshotSchema, SpoilageResponseSchema } from "@/lib/pos/schemas";
import { addDays, madridToday } from "@/lib/time";
import { CASE_SIZE, WASTE_CASES } from "../fixtures/question-cases";
import { createProduct, createTestDb, EVERY_DAY, expectRpcError, madridInstant, rows, setOpeningDays, setTills, value } from "./helpers";

/**
 * Migration 20261229000600: waste as an entry of a tablet's queue. Staff are never held back: what looks
 * odd is stored and marked. Shop 1 sells at the till, so its stock is known; Shop 3 on its scale.
 */
let db: PGlite;
const today = madridToday();
const day = (n: number) => addDays(today, n);

beforeAll(async () => {
  db = await createTestDb();
  await db.exec("delete from public.calendar_events");
  await setTills(db, [1]);
  for (const shop of [1, 3]) await setOpeningDays(db, shop, EVERY_DAY, day(-30));
  // Shop 1 has sold something on every opening day, so nothing makes its stock doubtful.
  const filler = await createProduct(db, { name: "Relleno" });
  for (let n = -6; n < 0; n += 1) {
    await value(db, "public.record_sale(1::smallint, 'cash', $1::jsonb, gen_random_uuid(), $2)", [JSON.stringify([{ product_id: filler, grams_sold: 1, price_per_kg: 1 }]), await madridInstant(db, day(n), "12:00")]);
  }
});
afterAll(() => db.close());

let n = 0;
/** A product with `record` grams (or units) recorded in the shop four days ago. */
async function stocked(shop: number, record: number, crate: number, unit = false): Promise<string> {
  const id = await createProduct(db, { name: `Producto ${(n += 1)}`, crateWeightGrams: unit ? 1000 : crate, ...(unit ? { category: "Envasados", pricePerKg: 0, active: false } : {}) });
  if (unit) await db.query("update public.products set sold_by = 'unit', units_per_case = $2, unit_price = 1.5, is_active = true where id = $1", [id, crate]);
  await db.query(
    `insert into public.inventory_ledger (shop_id, product_id, grams_delta, units_delta, movement_type, reference_id, created_at)
     values ($1, $2, $3, $4, ($5)::public.movement_type, gen_random_uuid(), now() - interval '4 days')`,
    [shop, id, unit ? null : record, unit ? record : null, record < 0 ? "spoilage" : "unloading"],
  );
  return id;
}

async function bin(shop: number, product: string, amount: { grams: number } | { units: number }, o: { entry?: string; day?: string; occurred_at?: string; answers?: object } = {}) {
  const now = new Date().toISOString();
  const { entry = "scale", answers, ...rest } = o;
  const event = TillEventRequestSchema.parse({ event_id: randomUUID(), kind: "waste", shop_id: shop, day: today, occurred_at: now, sent_at: now, unsent_sales: 0, ...rest, payload: { product_id: product, entry, ...amount, ...(answers ? { answers } : {}) } });
  const answer = TillEventAnswerSchema.parse(await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ ...event, actor: "staff" })]));
  const [{ doubtful }] = await rows<{ doubtful: boolean }>(db, "select doubtful from public.till_events where event_id = $1", [event.event_id]);
  return { event, answer, doubtful };
}

describe("an odd amount is stored and marked, never refused and never told", () => {
  it.each([
    ["record 600, crate 6 kg", 1, 600, 3_600, 3_601],
    ["record below zero, crate 6 kg", 1, -500, 3_000, 3_001],
    ["stock nobody knows, crate 6 kg", 3, 90_000, 12_000, 12_001],
  ])("%s", async (_, shop, record, fine, odd) => {
    for (const [grams, marked] of [[fine, false], [odd, true]] as const) {
      const id = await stocked(shop, record, 6_000);
      const { answer, doubtful } = await bin(shop, id, { grams });
      expect([grams, doubtful]).toEqual([grams, marked]);
      expect(SpoilageResponseSchema.parse(answer.result)).toMatchObject({ duplicate: false, remaining_grams: record - grams });
      expect(JSON.stringify(answer)).not.toMatch(/doubt/i);
    }
  });

  it("goods by unit: half a case above what there is", async () => {
    for (const [units, marked] of [[11, false], [12, true]] as const) expect([units, (await bin(1, await stocked(1, 5, 12, true), { units }, { entry: "units" })).doubtful]).toEqual([units, marked]);
  });

  it("marks what the tablet asks about, whatever was answered", async () => {
    for (const c of WASTE_CASES) {
      const shop = c.basis === "current" ? 1 : 3;
      const id = await stocked(shop, c.record, CASE_SIZE);
      const row = InventorySnapshotSchema.parse(await value(db, "public.inventory_snapshot()")).rows.find((r) => r.shop_id === shop && r.product_id === id);
      const asked = wasteQuestion(c.amount, { row, caseSize: CASE_SIZE }) !== null;
      const { doubtful } = await bin(shop, id, { grams: c.amount }, asked ? { answers: { over_stock: "yes" } } : {});
      expect([c.name, asked, doubtful]).toEqual([c.name, c.asks, c.asks]);
    }
  });
});

describe("what it writes", () => {
  it("one row, with how the weight was known, however often it is delivered", async () => {
    const id = await stocked(1, 40_000, 18_000);
    const { event } = await bin(1, id, { grams: 9_000 }, { entry: "crates" });
    for (let i = 0; i < 2; i += 1) expect(await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify({ ...event, sent_at: new Date().toISOString(), actor: "staff" })])).toMatchObject({ duplicate: true });
    await bin(1, id, { grams: 350 }, { entry: "typed" });
    expect(await rows(db, "select grams_delta::int as grams, note from public.inventory_ledger where product_id = $1 and movement_type = 'spoilage' order by id", [id])).toEqual([
      { grams: -9_000, note: "Estimado en cajas" },
      { grams: -350, note: "Peso escrito a mano" },
    ]);
    // The entry's id takes it back, as with waste recorded on its own.
    expect(await value(db, "public.void_spoilage($1)", [event.event_id])).toMatchObject({ already_voided: false });
  });

  it("dates it when it happened; finishing an earlier day, before anything that was counted that day", async () => {
    const id = await stocked(1, 40_000, 10_000);
    const at = await madridInstant(db, day(-1), "13:56");
    await bin(1, id, { grams: 1_000 }, { day: day(-1), occurred_at: at });
    await bin(1, id, { grams: 2_000 }, { day: day(-1), occurred_at: await madridInstant(db, today, "00:10") });
    const dated = await rows<{ at: string }>(db, "select to_char(happened_at at time zone 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') as at from public.inventory_ledger where product_id = $1 and movement_type = 'spoilage' order by id", [id]);
    expect(dated.map((r) => r.at)).toEqual([`${day(-1)} 13:56`, `${day(-1)} 06:00`]);
  });

  it("refuses only what cannot be booked: an unknown product, or kilos of something sold by unit", async () => {
    await expectRpcError(bin(1, randomUUID(), { grams: 100 }), "UNKNOWN_PRODUCT");
    await expectRpcError(bin(1, await stocked(1, 5, 12, true), { grams: 100 }), "INVALID_PAYLOAD");
  });
});
