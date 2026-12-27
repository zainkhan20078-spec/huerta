import { beforeAll, describe, expect, it } from "vitest";
import { RecordSaleResponseSchema } from "@/lib/contracts";
import {
  createProduct,
  expectRpcError,
  ingest,
  invoicePayload,
  one,
  publish,
  recordSale,
  rows,
  setupTestDb,
  stockedProduct,
  stockGrams,
  unload,
  value,
} from "./helpers";

const db = setupTestDb();
let orange: string;
let apple: string;

beforeAll(async () => {
  orange = (await stockedProduct(db(), { name: "Naranja", crates: 5, grams: 50_000, cost: 1.5, price: 2.99 })).productId;
  apple = (await stockedProduct(db(), { name: "Manzana", crates: 2, grams: 20_000, cost: 0.8, price: 1 })).productId;
});

describe("record_sale", () => {
  it("records sale, items and negative ledger rows with server-side half-up line totals", async () => {
    const before = await stockGrams(db(), 1, orange);
    const res = RecordSaleResponseSchema.parse(
      await recordSale(db(), {
        shopId: 1,
        payment: "card",
        deviceId: "  tablet-1  ",
        items: [
          { product_id: orange, grams_sold: 1230, price_per_kg: 2.99 }, // 3.6777 -> 3.68
          { product_id: apple, grams_sold: 1005, price_per_kg: 1 }, // 1.005 -> 1.01
        ],
      }),
    );
    expect(res.duplicate).toBe(false);
    expect(res.total_amount).toBe(4.69);

    const sale = await one<{ total: string; payment: string; device: string; shop: number }>(
      db(),
      "select total_amount::text as total, payment_method::text as payment, device_id as device, shop_id as shop from public.sales where id = $1",
      [res.sale_id],
    );
    expect(sale).toEqual({ total: "4.69", payment: "card", device: "tablet-1", shop: 1 });

    const items = await rows<{ grams: number; line_total: string; ledger_delta: number; same_time: boolean }>(
      db(),
      `select si.grams_sold::int as grams, si.line_total::text as line_total, l.grams_delta::int as ledger_delta,
              si.created_at = s.created_at as same_time
         from public.sale_items si
         join public.sales s on s.id = si.sale_id
         join public.inventory_ledger l on l.reference_id = si.id and l.movement_type = 'sale' and l.shop_id = 1
        where si.sale_id = $1
        order by si.grams_sold`,
      [res.sale_id],
    );
    expect(items).toEqual([
      { grams: 1005, line_total: "1.01", ledger_delta: -1005, same_time: true },
      { grams: 1230, line_total: "3.68", ledger_delta: -1230, same_time: true },
    ]);
    expect(await stockGrams(db(), 1, orange)).toBe(before - 1230);
  });

  it("is idempotent on p_sale_id: a replay returns the original sale with duplicate:true", async () => {
    const saleId = "5a1e0000-0000-4000-8000-000000000001";
    const first = await recordSale(db(), { shopId: 2, saleId, items: [{ product_id: orange, grams_sold: 500, price_per_kg: 2 }] });
    const ledgerBefore = await value<number>(db(), "(select count(*) from public.inventory_ledger)::int");

    // Even a replay with different items acknowledges the stored sale and writes nothing.
    const replay = await recordSale(db(), { shopId: 2, saleId, items: [{ product_id: apple, grams_sold: 9999, price_per_kg: 9 }] });

    expect(first).toEqual({ sale_id: saleId, total_amount: 1, duplicate: false });
    expect(replay).toEqual({ sale_id: saleId, total_amount: 1, duplicate: true });
    expect(await value<number>(db(), "(select count(*) from public.sales where id = $1)::int", [saleId])).toBe(1);
    expect(await value<number>(db(), "(select count(*) from public.sale_items where sale_id = $1)::int", [saleId])).toBe(1);
    expect(await value<number>(db(), "(select count(*) from public.inventory_ledger)::int")).toBe(ledgerBefore);
  });

  it("acknowledges a replay of an old sale instead of failing with SALE_TOO_OLD", async () => {
    const saleId = "5a1e0000-0000-4000-8000-000000000002";
    const soldAt = await value<string>(db(), "(now() - interval '29 days')::text");
    await recordSale(db(), { shopId: 1, saleId, soldAt, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }] });
    await db().query("update public.sales set created_at = now() - interval '45 days' where id = $1", [saleId]);
    const replay = await recordSale(db(), { shopId: 1, saleId, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }] });
    expect(replay.duplicate).toBe(true);
  });

  it("resolves a concurrent replay that wins the insert race (on conflict path)", async () => {
    // PGlite has one connection, so the race is simulated: a test-only BEFORE INSERT
    // trigger commits the "other" request's row right before record_sale's INSERT.
    await db().exec(`
      create function public.test_sale_race() returns trigger language plpgsql as $$
      begin
        if pg_trigger_depth() = 1 and new.id in ('5a1e0000-0000-4000-8000-0000000000a1', '5a1e0000-0000-4000-8000-0000000000a2') then
          insert into public.sales (id, shop_id, total_amount, payment_method)
          values (new.id, case when new.id = '5a1e0000-0000-4000-8000-0000000000a1' then new.shop_id else 3 end, 7.77, 'cash');
        end if;
        return new;
      end $$;
      create trigger test_sale_race before insert on public.sales for each row execute function public.test_sale_race();
    `);
    try {
      const sameShop = await recordSale(db(), {
        shopId: 1,
        saleId: "5a1e0000-0000-4000-8000-0000000000a1",
        items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }],
      });
      expect(sameShop).toEqual({ sale_id: "5a1e0000-0000-4000-8000-0000000000a1", total_amount: 7.77, duplicate: true });
      expect(await value<number>(db(), "(select count(*)::int from public.sale_items where sale_id = '5a1e0000-0000-4000-8000-0000000000a1')")).toBe(0);

      await expectRpcError(
        recordSale(db(), {
          shopId: 1,
          saleId: "5a1e0000-0000-4000-8000-0000000000a2",
          items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }],
        }),
        "SALE_ID_CONFLICT",
      );
    } finally {
      await db().exec("drop trigger test_sale_race on public.sales; drop function public.test_sale_race();");
    }
  });

  it("rejects a sale id that belongs to another shop (SALE_ID_CONFLICT)", async () => {
    const saleId = "5a1e0000-0000-4000-8000-000000000003";
    await recordSale(db(), { shopId: 1, saleId, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }] });
    await expectRpcError(
      recordSale(db(), { shopId: 3, saleId, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }] }),
      "SALE_ID_CONFLICT",
    );
  });

  it("keeps the device time of offline sales, clamps future times to now and rejects sales older than 30 days", async () => {
    const past = await value<string>(db(), "(now() - interval '3 days')::text");
    const offline = await recordSale(db(), { shopId: 1, soldAt: past, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }] });
    const offlineRow = await one<{ ok: boolean; received_later: boolean }>(
      db(),
      `select created_at = $2::timestamptz as ok,
              received_at > created_at + interval '2 days' and received_at <= now() as received_later
         from public.sales where id = $1`,
      [offline.sale_id, past],
    );
    expect(offlineRow).toEqual({ ok: true, received_later: true });

    const future = await value<string>(db(), "(now() + interval '2 hours')::text");
    const clamped = await recordSale(db(), { shopId: 1, soldAt: future, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }] });
    expect(await value<boolean>(db(), "(select created_at <= now() from public.sales where id = $1)", [clamped.sale_id])).toBe(true);

    const tooOld = await value<string>(db(), "(now() - interval '31 days')::text");
    await expectRpcError(
      recordSale(db(), { shopId: 1, soldAt: tooOld, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 2 }] }),
      "SALE_TOO_OLD",
    );
  });

  it("snapshots the cost of the latest PUBLISHED line (drafts ignored) and null for never-costed products", async () => {
    const { productId, lineId } = await stockedProduct(db(), { name: "Pera", crates: 2, grams: 20_000, cost: 1.5, price: 2.5 });
    // A newer published purchase at a different cost.
    const second = await ingest(db(), invoicePayload({ lines: [{ name: "Pera", crates: 1, grams: 10_000, cost: 1.8125, price: 2.6 }] }));
    await unload(db(), second.lines[0].invoice_line_id, 1, 1);
    await publish(db(), [{ invoice_line_id: second.lines[0].invoice_line_id, final_retail_price_per_kg: 2.6 }]);
    // A newer DRAFT line must not leak into cost snapshots.
    await ingest(db(), invoicePayload({ lines: [{ name: "Pera", crates: 1, grams: 10_000, cost: 9.99, price: 12 }] }));
    const neverCosted = await createProduct(db(), { name: "Producto sin coste" });

    const sale = await recordSale(db(), {
      shopId: 1,
      items: [
        { product_id: productId, grams_sold: 1000, price_per_kg: 2.6 },
        { product_id: neverCosted, grams_sold: 1000, price_per_kg: 2 },
      ],
    });
    const costs = await rows<{ product_id: string; cost: string | null }>(
      db(),
      "select product_id, cost_per_kg_snapshot::text as cost from public.sale_items where sale_id = $1",
      [sale.sale_id],
    );
    expect(Object.fromEntries(costs.map((c) => [c.product_id, c.cost]))).toEqual({
      [productId]: "1.8941", // 1.8125 with IVA + recargo
      [neverCosted]: null,
    });
    expect(lineId).not.toBe(second.lines[0].invoice_line_id);
  });

  it("never blocks on negative stock", async () => {
    const empty = await createProduct(db(), { name: "Sin stock" });
    await recordSale(db(), { shopId: 2, items: [{ product_id: empty, grams_sold: 750, price_per_kg: 3 }] });
    expect(await stockGrams(db(), 2, empty)).toBe(-750);
  });

  it("validates the payload defensively (INVALID_PAYLOAD)", async () => {
    const bad: unknown[] = [
      [],
      Array.from({ length: 201 }, () => ({ product_id: orange, grams_sold: 1, price_per_kg: 1 })),
      [{ product_id: orange, grams_sold: 0, price_per_kg: 1 }],
      [{ product_id: orange, grams_sold: 12.5, price_per_kg: 1 }],
      [{ product_id: orange, grams_sold: 100_001, price_per_kg: 1 }],
      [{ product_id: orange, grams_sold: "100", price_per_kg: 1 }],
      [{ product_id: orange, grams_sold: 100, price_per_kg: 1.234 }],
      [{ product_id: orange, grams_sold: 100, price_per_kg: 1000 }],
      [{ product_id: orange, grams_sold: 100, price_per_kg: -1 }],
      [{ product_id: "not-a-uuid", grams_sold: 100, price_per_kg: 1 }],
      [{ grams_sold: 100, price_per_kg: 1 }],
      ["item"],
      { product_id: orange },
    ];
    for (const items of bad) {
      await expectRpcError(
        value(db(), "public.record_sale(1::smallint, 'cash', $1::jsonb)", [JSON.stringify(items)]),
        "INVALID_PAYLOAD",
      );
    }
    await expectRpcError(
      value(db(), "public.record_sale(1::smallint, 'cash', $1::jsonb, p_device_id => repeat('x', 129))", [
        JSON.stringify([{ product_id: orange, grams_sold: 1, price_per_kg: 1 }]),
      ]),
      "INVALID_PAYLOAD",
    );
    await expectRpcError(
      value(db(), "public.record_sale(1::smallint, 'cash', $1::jsonb, p_sale_id => null)", [
        JSON.stringify([{ product_id: orange, grams_sold: 1, price_per_kg: 1 }]),
      ]),
      "INVALID_PAYLOAD",
    );
  });

  it("rejects unknown products and shops without writing anything", async () => {
    const salesBefore = await value<number>(db(), "(select count(*) from public.sales)::int");
    const err = await expectRpcError(
      recordSale(db(), {
        shopId: 1,
        items: [
          { product_id: orange, grams_sold: 100, price_per_kg: 1 },
          { product_id: "00000000-0000-4000-8000-00000000dead", grams_sold: 100, price_per_kg: 1 },
        ],
      }),
      "UNKNOWN_PRODUCT",
    );
    expect(err.detail).toContain("00000000-0000-4000-8000-00000000dead");
    await expectRpcError(
      recordSale(db(), { shopId: 9, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 1 }] }),
      "SHOP_NOT_FOUND",
    );
    expect(await value<number>(db(), "(select count(*) from public.sales)::int")).toBe(salesBefore);
  });

  it("accepts sales for an inactive shop (an offline-queued ticket is never lost)", async () => {
    await db().query("update public.shops set is_active = false where id = 3");
    try {
      const res = await recordSale(db(), { shopId: 3, items: [{ product_id: orange, grams_sold: 100, price_per_kg: 1 }] });
      expect(res.duplicate).toBe(false);
    } finally {
      await db().query("update public.shops set is_active = true where id = 3");
    }
  });
});
