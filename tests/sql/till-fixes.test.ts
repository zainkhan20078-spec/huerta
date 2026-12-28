import { beforeAll, describe, expect, it } from "vitest";
import { createProduct, expectRpcError, ingest, invoicePayload, one, publish, recordSale, rows, setupTestDb, stockedProduct, stockGrams, value } from "./helpers";

/**
 * 20261228220000_till_fixes.sql: a transfer cannot take a shop below zero, impossible crate
 * weights are refused, and "Añadir a mano" retried adds once.
 */

const db = setupTestDb();

async function till(shop: number, on: boolean): Promise<void> {
  await db().query(
    `insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('till', $1, $2, 'test')
     on conflict (key, shop_id, baseline) do update set enabled = excluded.enabled`,
    [shop, on],
  );
}

/** One crate of `crateGrams` in `shop`, its till on. */
async function oneCrateAt(name: string, shop: number, crateGrams = 5_000, crates = 1): Promise<string> {
  const { productId } = await stockedProduct(db(), { name, shopId: shop, crates, grams: crates * crateGrams });
  await till(shop, true);
  return productId;
}

async function request(from: number, to: number, product: string, crates: number): Promise<string> {
  const r = await value<{ transfer: { id: string } }>(db(), "public.request_stock_transfer($1::smallint, $2::smallint, $3::uuid, $4::int, null)", [
    from,
    to,
    product,
    crates,
  ]);
  return r.transfer.id;
}

const approve = (id: string) => value(db(), "public.approve_stock_transfer($1::uuid)", [id]);

const statusOf = async (id: string) => (await one<{ status: string }>(db(), "select status::text from public.stock_transfers where id = $1", [id])).status;

describe("approve_stock_transfer never takes a shop below zero", () => {
  it("refuses, says how much there is, and leaves the request pending", async () => {
    const kiwi = await oneCrateAt("Kiwi", 1);
    const id = await request(1, 2, kiwi, 10);

    const err = await expectRpcError(approve(id), "TRANSFER_EXCEEDS_STOCK");

    expect(JSON.parse(err.detail ?? "")).toMatchObject({ product: "Kiwi", available_grams: 5_000, requested_grams: 50_000, crate_grams: 5_000 });
    expect(await statusOf(id)).toBe("pending");
    expect(await stockGrams(db(), 1, kiwi)).toBe(5_000);
    expect(await stockGrams(db(), 2, kiwi)).toBe(0);
  });

  it("approves exactly what is there", async () => {
    const pera = await oneCrateAt("Pera", 1);
    await approve(await request(1, 2, pera, 1));
    expect(await stockGrams(db(), 1, pera)).toBe(0);
  });

  it("lets only the first of two requests that together exceed the stock through", async () => {
    const lima = await oneCrateAt("Lima", 1, 5_000, 2);
    const first = await request(1, 2, lima, 2);
    const second = await request(1, 3, lima, 2);

    await approve(first);
    await expectRpcError(approve(second), "TRANSFER_EXCEEDS_STOCK");
    expect(await stockGrams(db(), 1, lima)).toBe(0);
  });

  it("locks the giving shop's product, so two approvals at once take turns", async () => {
    const mango = await oneCrateAt("Mango", 1);
    const id = await request(1, 2, mango, 1);
    await db().transaction(async (tx) => {
      await tx.query("select public.approve_stock_transfer($1::uuid)", [id]);
      const [{ held }] = await rows<{ held: number }>(tx, "select count(*)::int as held from pg_locks where locktype = 'advisory' and granted");
      expect(held).toBeGreaterThan(0);
    });
  });

  it("allows it when the giving shop's till is off: its stock is not known", async () => {
    const coco = await oneCrateAt("Coco", 1);
    await till(1, false);
    await approve(await request(1, 2, coco, 10));
    expect(await stockGrams(db(), 2, coco)).toBe(50_000);
  });

  it("reads the till switch as the app does: the shop's own choice before every shop's", async () => {
    const higo = await oneCrateAt("Higo", 1);
    await db().query("delete from public.feature_settings where key = 'till' and not baseline");
    await db().query("insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('till', null, true, 'test')");
    await expectRpcError(approve(await request(1, 2, higo, 3)), "TRANSFER_EXCEEDS_STOCK");
    await till(1, false);
    await approve(await request(1, 2, higo, 4));
  });
});

describe("crate weights that make no sense are refused", () => {
  const manual = {
    category_bracket: "Fruta",
    cost_per_kg: 1,
    crates_by_shop: { "1": 2, "2": 0, "3": 0 },
    markup_percent: 35,
    final_retail_price_per_kg: 2,
    is_promo: false,
  };
  const createManual = (over: Record<string, unknown>) =>
    value(db(), "public.create_manual_item($1::jsonb)", [JSON.stringify({ ...manual, total_weight_grams: 20_000, ...over })]);

  it.each([
    ["1 g typed per crate", { product_name: "Uno", crate_weight_grams: 1 }],
    ["100 g per crate from the total", { product_name: "Dos", total_weight_grams: 200 }],
    ["600 kg typed per crate", { product_name: "Tres", crate_weight_grams: 600_000 }],
    ["600 kg per crate from the total", { product_name: "Cuatro", total_weight_grams: 1_200_000 }],
  ])("create_manual_item: %s", async (_label, over) => {
    await expectRpcError(createManual(over), "CRATE_WEIGHT_INVALID");
  });

  it("keeps the limits themselves: a 250 g tray and a 500 kg bin", async () => {
    await createManual({ product_name: "Fisalis", total_weight_grams: 500, crate_weight_grams: 250 });
    await createManual({ product_name: "Sandia bin", total_weight_grams: 1_000_000, crate_weight_grams: 500_000 });
  });

  it("ingest_parsed_invoice: a line whose crates would weigh 1 g", async () => {
    await expectRpcError(ingest(db(), invoicePayload({ lines: [{ name: "Cereza", crates: 10, grams: 10, cost: 1, price: 2 }] })), "CRATE_WEIGHT_INVALID");
  });

  /** A product stored before the check existed. */
  async function oldBadProduct(name: string, grams: number): Promise<string> {
    await db().exec("alter table public.products disable trigger products_crate_weight_check");
    const id = await createProduct(db(), { name, crateWeightGrams: grams });
    await db().exec("alter table public.products enable trigger products_crate_weight_check");
    return id;
  }

  it("request_stock_transfer: no crates of a product whose stored weight is a mistake", async () => {
    const id = await oldBadProduct("Mora", 1);
    await expectRpcError(request(1, 2, id, 2), "CRATE_WEIGHT_INVALID");
  });

  it("an old product with a bad weight still sells and takes new prices, and can be put right", async () => {
    const id = await oldBadProduct("Ciruela", 1);
    await recordSale(db(), { shopId: 1, items: [{ product_id: id, grams_sold: 500, price_per_kg: 2 }] });

    const scan = await ingest(db(), invoicePayload({ lines: [{ name: "Ciruela", crates: 2, grams: 12_000, cost: 1, price: 2.4 }] }));
    await publish(db(), [{ invoice_line_id: scan.lines[0].invoice_line_id, final_retail_price_per_kg: 2.4 }]);

    await createManual({ product_name: "Ciruela", total_weight_grams: 12_000, crate_weight_grams: 6_000 });
    const [{ crate }] = await rows<{ crate: number }>(db(), "select default_crate_weight_grams as crate from public.products where id = $1", [id]);
    expect(crate).toBe(6_000);
  });
});

describe("create_manual_item_once", () => {
  const payload = JSON.stringify({
    product_name: "Membrillo",
    category_bracket: "Fruta",
    cost_per_kg: 1,
    total_weight_grams: 30_000,
    crates_by_shop: { "1": 3, "2": 0, "3": 0 },
    markup_percent: 35,
    final_retail_price_per_kg: 2,
    is_promo: false,
  });
  const create = (requestId: string) =>
    value<{ invoice_id: string; invoice_line_id: string; product_id: string; duplicate: boolean }>(db(), "public.create_manual_item_once($1::uuid, $2::jsonb)", [
      requestId,
      payload,
    ]);
  const invoices = async () =>
    (await one<{ n: number }>(db(), "select count(*)::int as n from public.invoice_lines where raw_product_name = 'Membrillo'")).n;

  let first: Awaited<ReturnType<typeof create>>;
  beforeAll(async () => {
    first = await create("0b6e2a1c-6c0e-4d27-9a3f-1f1c2b7a9d11");
  });

  it("answers a retry with what the first try made, and adds nothing", async () => {
    expect(first.duplicate).toBe(false);
    const again = await create("0b6e2a1c-6c0e-4d27-9a3f-1f1c2b7a9d11");
    expect(again).toEqual({ ...first, duplicate: true });
    expect(await invoices()).toBe(1);
  });

  it("treats another request as another delivery", async () => {
    await create("5d8f9e2a-3b41-4f6a-8a0b-9c2d4e6f8a10");
    expect(await invoices()).toBe(2);
  });
});
