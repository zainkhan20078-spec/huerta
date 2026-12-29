import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { InventoryRowSchema } from "@/lib/contracts";
import { createProduct, createTestDb, setNow, expectPgError, expectRpcError, one, recordSale, rows, setTills, setupTestDb, stockedProduct, value } from "./helpers";

const SnapshotSchema = z.object({ max_ledger_id: z.number().int(), rows: z.array(InventoryRowSchema) });

const db = setupTestDb();
let stocked: string;

beforeAll(async () => {
  // 3 crates of 5000 g at Shop 2, minus a sale -> 12345 g.
  stocked = (await stockedProduct(db(), { name: "Calabacín", category: "Hortaliza", shopId: 2, crates: 3, grams: 15_000 })).productId;
  await db().query("update public.products set default_crate_weight_grams = 5000 where id = $1", [stocked]);
  await recordSale(db(), { shopId: 2, items: [{ product_id: stocked, grams_sold: 2655, price_per_kg: 1.79 }] });
});

describe("inventory_ledger", () => {
  it("is append-only: UPDATE, DELETE and TRUNCATE raise LEDGER_APPEND_ONLY", async () => {
    const id = await value<number>(db(), "(select min(id)::int from public.inventory_ledger)");
    await expectRpcError(db().query("update public.inventory_ledger set grams_delta = 1 where id = $1", [id]), "LEDGER_APPEND_ONLY");
    await expectRpcError(db().query("delete from public.inventory_ledger where id = $1", [id]), "LEDGER_APPEND_ONLY");
    await expectRpcError(db().query("truncate public.inventory_ledger"), "LEDGER_APPEND_ONLY");
    expect(await value<number>(db(), "(select count(*) from public.inventory_ledger where id = $1)::int", [id])).toBe(1);
  });

  it("enforces the sign of each movement type and rejects zero deltas", async () => {
    const insert = (grams: number, type: string) =>
      db().query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type) values (1, $1, $2, $3::public.movement_type)", [
        stocked,
        grams,
        type,
      ]);
    await expectPgError(insert(100, "sale"), /inventory_ledger_sign_check/);
    await expectPgError(insert(100, "spoilage"), /inventory_ledger_sign_check/);
    await expectPgError(insert(100, "transfer_out"), /inventory_ledger_sign_check/);
    await expectPgError(insert(-100, "unloading"), /inventory_ledger_sign_check/);
    await expectPgError(insert(-100, "transfer_in"), /inventory_ledger_sign_check/);
    await expectPgError(insert(0, "spoilage"), /inventory_ledger_grams_delta_non_zero/);
    await insert(-250, "spoilage");
  });

  it("posts each unloading event and sale item at most once (partial unique indexes)", async () => {
    const ref = await value<string>(db(), "(select reference_id::text from public.inventory_ledger where movement_type = 'unloading' limit 1)");
    await expectPgError(
      db().query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) values (1, $1, 5, 'unloading', $2)", [
        stocked,
        ref,
      ]),
      /inventory_ledger_unloading_ref_uidx/,
    );
  });
});

describe("record_spoilage", () => {
  interface SpoilageResult {
    ledger_id: number;
    duplicate: boolean;
    remaining_grams: number;
  }
  let lettuce: string;
  const spoil = (eventId: string | null, shopId: number | null, productId: string | null, grams: number | null, note: string | null = null) =>
    value<SpoilageResult>(db(), "public.record_spoilage($1::uuid, $2::smallint, $3::uuid, $4::int, $5::text)", [eventId, shopId, productId, grams, note]);
  const ledgerRows = () => value<number>(db(), "(select count(*)::int from public.inventory_ledger)");

  beforeAll(async () => {
    // 2 crates / 16 kg unloaded at Shop 3.
    lettuce = (await stockedProduct(db(), { name: "Lechuga Merma", category: "Verdura", shopId: 3, crates: 2, grams: 16_000 })).productId;
  });

  it("writes one NEGATIVE spoilage row keyed by the event id and returns the shop balance after it", async () => {
    const eventId = randomUUID();
    const res = await spoil(eventId, 3, lettuce, 1250, "  Hojas podridas \n");
    expect(res).toEqual({ ledger_id: expect.any(Number), duplicate: false, remaining_grams: 14_750 });
    expect(
      await one(
        db(),
        "select shop_id, product_id::text, grams_delta::int, movement_type::text, reference_id::text, note from public.inventory_ledger where id = $1",
        [res.ledger_id],
      ),
    ).toEqual({ shop_id: 3, product_id: lettuce, grams_delta: -1250, movement_type: "spoilage", reference_id: eventId, note: "Hojas podridas" });
    expect(await value<number>(db(), "(select remaining_grams::int from public.v_shop_live_inventory where shop_id = 3 and product_id = $1)", [lettuce])).toBe(14_750);
  });

  it("is idempotent on p_event_id: a replay returns the original ledger_id and writes nothing", async () => {
    const eventId = randomUUID();
    const first = await spoil(eventId, 3, lettuce, 500);
    const before = await ledgerRows();
    const replay = await spoil(eventId, 3, lettuce, 500, "otra nota");
    expect(replay).toEqual({ ledger_id: first.ledger_id, duplicate: true, remaining_grams: first.remaining_grams });
    expect(await ledgerRows()).toBe(before);

    // Acknowledged even after the shop was deactivated (offline retry).
    await db().query("update public.shops set is_active = false where id = 3");
    try {
      expect((await spoil(eventId, 3, lettuce, 500)).duplicate).toBe(true);
    } finally {
      await db().query("update public.shops set is_active = true where id = 3");
    }

    // Same id, different movement: a client bug, never silently dropped.
    await expectRpcError(spoil(eventId, 2, lettuce, 500), "SPOILAGE_ID_CONFLICT");
    await expectRpcError(spoil(eventId, 3, lettuce, 501), "SPOILAGE_ID_CONFLICT");
    await expectRpcError(spoil(eventId, 3, stocked, 500), "SPOILAGE_ID_CONFLICT");
    expect(await ledgerRows()).toBe(before);
  });

  it("answers duplicate:true when a concurrent replay wins the insert race (partial unique index)", async () => {
    // PGlite has one connection: a test-only trigger inserts the same event right before ours.
    await db().exec(`
      create function public.test_spoilage_race() returns trigger language plpgsql as $$
      begin
        if pg_trigger_depth() = 1 and new.movement_type = 'spoilage' then
          insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id)
          values (new.shop_id, new.product_id, new.grams_delta, 'spoilage', new.reference_id);
        end if;
        return new;
      end $$;
      create trigger test_spoilage_race before insert on public.inventory_ledger
        for each row execute function public.test_spoilage_race();`);
    try {
      const eventId = randomUUID();
      const res = await spoil(eventId, 3, lettuce, 100);
      expect(res.duplicate).toBe(true);
      expect(await value<number>(db(), "(select count(*)::int from public.inventory_ledger where reference_id = $1)", [eventId])).toBe(1);
      expect(res.ledger_id).toBe(await value<number>(db(), "(select id::int from public.inventory_ledger where reference_id = $1)", [eventId]));
    } finally {
      await db().exec("drop trigger test_spoilage_race on public.inventory_ledger; drop function public.test_spoilage_race();");
    }
  });

  it("never blocks on stock (like sales): the balance may go negative", async () => {
    const empty = await createProduct(db(), { name: "Sin stock merma" });
    expect(await spoil(randomUUID(), 1, empty, 300)).toEqual({ ledger_id: expect.any(Number), duplicate: false, remaining_grams: -300 });
  });

  it("validates its inputs (INVALID_PAYLOAD, SHOP_NOT_FOUND, UNKNOWN_PRODUCT) and writes nothing", async () => {
    const before = await ledgerRows();
    await expectRpcError(spoil(null, 3, lettuce, 100), "INVALID_PAYLOAD");
    for (const grams of [null, 0, -5, 100_001]) await expectRpcError(spoil(randomUUID(), 3, lettuce, grams), "INVALID_PAYLOAD");
    await expectRpcError(spoil(randomUUID(), 3, lettuce, 100, "x".repeat(201)), "INVALID_PAYLOAD");
    await expectRpcError(spoil(randomUUID(), null, lettuce, 100), "INVALID_PAYLOAD");
    await expectRpcError(spoil(randomUUID(), 3, null, 100), "INVALID_PAYLOAD");
    await expectRpcError(spoil(randomUUID(), 9, lettuce, 100), "SHOP_NOT_FOUND");
    await db().query("update public.shops set is_active = false where id = 2");
    try {
      await expectRpcError(spoil(randomUUID(), 2, lettuce, 100), "SHOP_NOT_FOUND");
    } finally {
      await db().query("update public.shops set is_active = true where id = 2");
    }
    await expectRpcError(spoil(randomUUID(), 3, randomUUID(), 100), "UNKNOWN_PRODUCT");
    expect(await ledgerRows()).toBe(before);
    expect((await spoil(randomUUID(), 3, lettuce, 100_000)).duplicate).toBe(false);
  });
});

describe("the tills' poll", () => {
  it("asks once per shop about its days, whatever the statistics say of the stock: every sale waits meanwhile", async () => {
    const own = await createTestDb({ clock: true });
    try {
      await setNow(own, "2026-12-29T09:00:00Z");
      await own.exec(`
        insert into public.products (name, category_bracket, default_crate_weight_grams, current_retail_price_per_kg, is_active)
          select 'Producto ' || g, 'Fruta', 10000, 2, true from generate_series(1, 60) g;
        insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id)
          select s.id, p.id, 100000, 'unloading', gen_random_uuid() from public.shops s, public.products p where p.name like 'Producto %'`);
      await own.exec("set track_functions = 'all'");
      const asked = () => value<number>(own, "(select coalesce(sum(calls), 0)::int from pg_stat_xact_user_functions where funcname in ('last_unrecorded_day', 'till_part_days', 'sells_unrecorded'))");
      // As after a new shop's first day, or a rebuild: the last ANALYZE saw no rows, or one.
      for (const seen of [0, 1]) {
        await own.exec(`delete from public.stock_levels where product_id not in (select id from public.products order by id limit ${seen}); analyze public.stock_levels; select private.rebuild_stock_levels()`);
        // In one transaction: between two of them PostgreSQL may put its counters back to zero.
        await own.exec("begin");
        const before = await asked();
        await own.exec("select public.inventory_snapshot()");
        const questions = (await asked()) - before;
        await own.exec("commit");
        // Four for each of the three shops at midday, and not for each of their 180 products.
        expect([seen, questions]).toEqual([seen, 12]);
      }
      // Before 06:00 no shop has sold on its scale yet: one question less for each.
      await setNow(own, "2026-12-29T04:00:00Z");
      await own.exec("begin");
      const before = await asked();
      await own.exec("select public.inventory_snapshot()");
      expect((await asked()) - before).toBe(9);
      await own.exec("commit");
    } finally {
      await own.close();
    }
  });
});

describe("v_shop_live_inventory", () => {
  it("returns remaining grams / kg / crates per shop and product", async () => {
    const shop2 = await one<{ grams: number; kg: string; crates: string; shop_name: string; last: boolean }>(
      db(),
      `select remaining_grams::int as grams, remaining_kg::text as kg, remaining_crates::text as crates, shop_name,
              last_movement_at is not null as last
         from public.v_shop_live_inventory where shop_id = 2 and product_id = $1`,
      [stocked],
    );
    expect(shop2).toEqual({ grams: 12_345, kg: "12.345", crates: "2.5", shop_name: "Shop 2", last: true });
  });

  it("includes zero-stock rows for every active shop × active product, plus inactive products with history", async () => {
    const fresh = await createProduct(db(), { name: "Recién llegado" });
    const dormant = await createProduct(db(), { name: "Inactivo sin historia", active: false });
    const retired = await createProduct(db(), { name: "Retirado con historia", active: true });
    await recordSale(db(), { shopId: 1, items: [{ product_id: retired, grams_sold: 100, price_per_kg: 1 }] });
    await db().query("update public.products set is_active = false where id = $1", [retired]);

    const byProduct = async (id: string) =>
      rows<{ shop: number; grams: number; last: boolean }>(
        db(),
        "select shop_id as shop, remaining_grams::int as grams, last_movement_at is not null as last from public.v_shop_live_inventory where product_id = $1 order by shop_id",
        [id],
      );
    expect(await byProduct(fresh)).toEqual([
      { shop: 1, grams: 0, last: false },
      { shop: 2, grams: 0, last: false },
      { shop: 3, grams: 0, last: false },
    ]);
    expect(await byProduct(dormant)).toEqual([]);
    expect((await byProduct(retired)).map((r) => r.grams)).toEqual([-100, 0, 0]);

    await db().query("update public.shops set is_active = false where id = 3");
    try {
      expect((await byProduct(fresh)).map((r) => r.shop)).toEqual([1, 2]);
    } finally {
      await db().query("update public.shops set is_active = true where id = 3");
    }
  });
});

describe("inventory_snapshot", () => {
  it("returns max_ledger_id consistent with the rows of active products", async () => {
    await setTills(db(), [1, 2, 3]);
    const snap = SnapshotSchema.parse(await value(db(), "public.inventory_snapshot()"));
    expect(snap.max_ledger_id).toBe(await value<number>(db(), "(select max(id)::int from public.inventory_ledger)"));

    const expected = await rows<{ shop_id: number; product_id: string; remaining_grams: number }>(
      db(),
      "select shop_id, product_id, remaining_grams::int as remaining_grams from public.v_shop_live_inventory where is_active order by shop_id, product_name, product_id",
    );
    expect(snap.rows.map(({ shop_id, product_id, remaining_grams }) => ({ shop_id, product_id, remaining_grams }))).toEqual(expected);
    expect(snap.rows.find((r) => r.shop_id === 2 && r.product_id === stocked)).toEqual({
      shop_id: 2,
      product_id: stocked,
      remaining_grams: 12_345,
      remaining_crates: 2.5,
    });

    // Every ledger row written after the snapshot has a larger id: the POS can apply it.
    await recordSale(db(), { shopId: 2, items: [{ product_id: stocked, grams_sold: 45, price_per_kg: 1.79 }] });
    const newIds = await rows<{ id: number }>(db(), "select id::int from public.inventory_ledger where id > $1", [snap.max_ledger_id]);
    expect(newIds).toHaveLength(1);
    const next = SnapshotSchema.parse(await value(db(), "public.inventory_snapshot()"));
    expect(next.max_ledger_id).toBe(newIds[0].id);
    expect(next.rows.find((r) => r.shop_id === 2 && r.product_id === stocked)?.remaining_grams).toBe(12_300);
  });

  it("returns max_ledger_id 0 and an empty-stock catalog on an empty ledger", async () => {
    const empty = await createTestDb();
    try {
      await createProduct(empty, { name: "Solo" });
      const snap = SnapshotSchema.parse(await value(empty, "public.inventory_snapshot()"));
      expect(snap.max_ledger_id).toBe(0);
      expect(snap.rows).toHaveLength(3);
      expect(snap.rows.every((r) => r.remaining_grams === 0 && r.remaining_crates === 0)).toBe(true);
    } finally {
      await empty.close();
    }
  });
});
