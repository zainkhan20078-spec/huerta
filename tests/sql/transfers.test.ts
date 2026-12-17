import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { StockTransferSchema } from "@/lib/contracts";
import { createProduct, expectRpcError, rows, setupTestDb, stockedProduct, stockGrams, value } from "./helpers";

const RequestResultSchema = z.object({ transfer: StockTransferSchema, duplicate: z.boolean() });
const ResolveResultSchema = z.object({
  transfer_id: z.uuid(),
  status: z.enum(["pending", "approved", "rejected"]),
  from_shop_id: z.number().int(),
  to_shop_id: z.number().int(),
  product_id: z.uuid(),
  product_name: z.string(),
  crates_requested: z.number().int(),
  grams_amount: z.number().int(),
  already_resolved: z.boolean(),
  from_remaining_grams: z.number().int(),
  to_remaining_grams: z.number().int(),
});

const db = setupTestDb();
let tomato: string;

beforeAll(async () => {
  // 10 crates × 6000 g, all at Shop 3.
  tomato = (await stockedProduct(db(), { name: "Tomate Daniela", category: "Hortaliza", shopId: 3, crates: 10, grams: 60_000 })).productId;
  await db().query("update public.products set default_crate_weight_grams = 6000 where id = $1", [tomato]);
});

async function request(from: number, to: number, product: string, crates: number, by: string | null = "Caja 1") {
  return RequestResultSchema.parse(
    await value(db(), "public.request_stock_transfer($1::smallint, $2::smallint, $3::uuid, $4::int, $5::text)", [from, to, product, crates, by]),
  );
}

async function approve(id: string) {
  return ResolveResultSchema.parse(await value(db(), "public.approve_stock_transfer($1::uuid)", [id]));
}

async function reject(id: string, reason: string | null = null) {
  return ResolveResultSchema.parse(await value(db(), "public.reject_stock_transfer($1::uuid, $2::text)", [id, reason]));
}

describe("request_stock_transfer", () => {
  it("creates a pending request with grams = crates × crate weight", async () => {
    const res = await request(3, 1, tomato, 2);
    expect(res.duplicate).toBe(false);
    expect(res.transfer).toMatchObject({
      from_shop_id: 3,
      to_shop_id: 1,
      product_id: tomato,
      crates_requested: 2,
      grams_amount: 12_000,
      status: "pending",
      resolved_at: null,
      requested_by: "Caja 1",
    });
  });

  it("dedupes an identical pending double tap within 2 minutes", async () => {
    const first = await request(3, 2, tomato, 1);
    const tap2 = await request(3, 2, tomato, 1);
    expect(tap2).toEqual({ ...first, duplicate: true });

    const different = await request(3, 2, tomato, 3);
    expect(different.duplicate).toBe(false);

    await db().query("update public.stock_transfers set requested_at = now() - interval '3 minutes' where id = $1", [first.transfer.id]);
    const later = await request(3, 2, tomato, 1);
    expect(later.duplicate).toBe(false);
    expect(later.transfer.id).not.toBe(first.transfer.id);
  });

  it("validates shops, product and crates", async () => {
    await expectRpcError(value(db(), "public.request_stock_transfer(1::smallint, 1::smallint, $1::uuid, 1)", [tomato]), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.request_stock_transfer(1::smallint, 2::smallint, $1::uuid, 0)", [tomato]), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.request_stock_transfer(1::smallint, 2::smallint, null, 1)"), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.request_stock_transfer(9::smallint, 2::smallint, $1::uuid, 1)", [tomato]), "SHOP_NOT_FOUND");
    await expectRpcError(
      value(db(), "public.request_stock_transfer(1::smallint, 2::smallint, '00000000-0000-4000-8000-000000000000'::uuid, 1)"),
      "UNKNOWN_PRODUCT",
    );
  });
});

describe("approve_stock_transfer", () => {
  it("approves and writes paired ledger rows, idempotently", async () => {
    const { transfer } = await request(3, 1, tomato, 4);
    const shop3Before = await stockGrams(db(), 3, tomato);
    const shop1Before = await stockGrams(db(), 1, tomato);

    const res = await approve(transfer.id);
    expect(res).toMatchObject({
      transfer_id: transfer.id,
      status: "approved",
      from_shop_id: 3,
      to_shop_id: 1,
      product_name: "Tomate Daniela",
      grams_amount: 24_000,
      already_resolved: false,
      from_remaining_grams: shop3Before - 24_000,
      to_remaining_grams: shop1Before + 24_000,
    });

    const ledger = await rows<{ shop: number; grams: number; type: string }>(
      db(),
      "select shop_id as shop, grams_delta::int as grams, movement_type::text as type from public.inventory_ledger where reference_id = $1 order by grams_delta",
      [transfer.id],
    );
    expect(ledger).toEqual([
      { shop: 3, grams: -24_000, type: "transfer_out" },
      { shop: 1, grams: 24_000, type: "transfer_in" },
    ]);
    expect(await value<boolean>(db(), "(select resolved_at is not null from public.stock_transfers where id = $1)", [transfer.id])).toBe(true);

    // Telegram retries the button callback: same answer, no new rows.
    const retry = await approve(transfer.id);
    expect(retry).toMatchObject({ status: "approved", already_resolved: true, from_remaining_grams: shop3Before - 24_000 });
    expect(await value<number>(db(), "(select count(*) from public.inventory_ledger where reference_id = $1)::int", [transfer.id])).toBe(2);
  });

  it("does not block on insufficient stock (the owner decides)", async () => {
    const empty = await createProduct(db(), { name: "Vacío", crateWeightGrams: 1000 });
    const { transfer } = await request(2, 1, empty, 1);
    const res = await approve(transfer.id);
    expect(res.from_remaining_grams).toBe(-1000);
  });

  it("raises TRANSFER_NOT_FOUND, TRANSFER_ALREADY_REJECTED and INVALID_PAYLOAD", async () => {
    await expectRpcError(value(db(), "public.approve_stock_transfer(null)"), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.reject_stock_transfer(null)"), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.approve_stock_transfer('00000000-0000-4000-8000-000000000000')"), "TRANSFER_NOT_FOUND");
    const { transfer } = await request(3, 2, tomato, 2, null);
    await reject(transfer.id);
    await expectRpcError(value(db(), "public.approve_stock_transfer($1::uuid)", [transfer.id]), "TRANSFER_ALREADY_REJECTED");
    expect(await value<number>(db(), "(select count(*) from public.inventory_ledger where reference_id = $1)::int", [transfer.id])).toBe(0);
  });
});

describe("reject_stock_transfer", () => {
  it("rejects with a reason, idempotently, without ledger rows", async () => {
    const { transfer } = await request(1, 2, tomato, 5);
    const res = await reject(transfer.id, "  No hay suficiente  ");
    expect(res).toMatchObject({ status: "rejected", already_resolved: false });
    expect(await value<string>(db(), "(select resolution_note from public.stock_transfers where id = $1)", [transfer.id])).toBe("No hay suficiente");
    expect((await reject(transfer.id)).already_resolved).toBe(true);
    expect(await value<number>(db(), "(select count(*) from public.inventory_ledger where reference_id = $1)::int", [transfer.id])).toBe(0);
  });

  it("raises TRANSFER_ALREADY_APPROVED and TRANSFER_NOT_FOUND", async () => {
    const { transfer } = await request(3, 1, tomato, 1, "x");
    await approve(transfer.id);
    await expectRpcError(value(db(), "public.reject_stock_transfer($1::uuid)", [transfer.id]), "TRANSFER_ALREADY_APPROVED");
    await expectRpcError(value(db(), "public.reject_stock_transfer('00000000-0000-4000-8000-000000000000')"), "TRANSFER_NOT_FOUND");
  });

  it("makes resolved transfers final while notification bookkeeping stays writable", async () => {
    const { transfer } = await request(3, 1, tomato, 1, "y");
    await approve(transfer.id);
    await db().query(
      "update public.stock_transfers set notified_at = now(), notification_channel = 'telegram', notification_message_ref = '1:2' where id = $1",
      [transfer.id],
    );
    await expectRpcError(
      db().query("update public.stock_transfers set status = 'pending', resolved_at = null where id = $1", [transfer.id]),
      "TRANSFER_ALREADY_RESOLVED",
    );
    await expectRpcError(db().query("update public.stock_transfers set grams_amount = 1 where id = $1", [transfer.id]), "TRANSFER_ALREADY_RESOLVED");
  });
});
