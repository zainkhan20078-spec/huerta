import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransferStore } from "@/lib/bot/transfer-store";
import { one, recordSale, setupTestDb, stockedProduct, value } from "../sql/helpers";
import { supabaseOver } from "../support/pglite-supabase";
import { asOwner, resetRequest } from "../support/session";

/**
 * The database approves a transfer, and then its answer still has to arrive. It may come after the
 * app has stopped waiting (8 s) or get lost. The crates have moved all the same, so the owner must
 * not be told that it failed. Against the real functions of the database.
 */

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => h.client }));

const { approveTransfer, rejectTransfer } = await import("@/app/admin/actions");

const db = setupTestDb();
const asked: string[] = [];

/** A client that loses the next `answers` answers about a decision. */
function losing(answers: number) {
  let left = answers;
  asked.length = 0;
  return supabaseOver(db(), {
    lose: (path) => {
      if (!/rpc\/(approve|reject)_stock_transfer/.test(path)) return false;
      asked.push(path);
      return left-- > 0;
    },
  });
}

/** Shop 1 has 3 crates of 5 kg, and Shop 2 asks for `crates` of them. */
async function request(crates = 1): Promise<{ id: string; product: string }> {
  const { productId } = await stockedProduct(db(), { name: `Kiwi ${randomUUID().slice(0, 6)}`, shopId: 1, crates: 3, grams: 15_000 });
  const { transfer } = await value<{ transfer: { id: string } }>(db(), "public.request_stock_transfer(1::smallint, 2::smallint, $1::uuid, $2::int, null)", [productId, crates]);
  return { id: transfer.id, product: productId };
}

const moved = (id: string) => one<{ status: string; movements: number }>(db(), "select t.status::text, (select count(*)::int from public.inventory_ledger l where l.reference_id = t.id) as movements from public.stock_transfers t where t.id = $1", [id]);

beforeEach(async () => {
  resetRequest();
  await asOwner();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("a decision whose answer gets lost", () => {
  it("is told as what it is: approved, once", async () => {
    const { id } = await request();
    h.client = losing(1);
    const answer = await approveTransfer({ transfer_id: id });
    expect(answer).toMatchObject({ ok: true, data: { status: "approved", already_resolved: false, message: expect.stringMatching(/^Traspaso aprobado: 1 caja de Kiwi/) } });
    expect(await moved(id)).toEqual({ status: "approved", movements: 2 });
  });

  it("is told as what it is: rejected", async () => {
    const { id } = await request();
    h.client = losing(1);
    expect(await rejectTransfer({ transfer_id: id })).toMatchObject({ ok: true, data: { status: "rejected", already_resolved: false } });
    expect(await moved(id)).toEqual({ status: "rejected", movements: 0 });
  });

  it("from Telegram or WhatsApp too", async () => {
    const { id } = await request();
    expect(await createTransferStore(losing(1)).approve(id)).toMatchObject({ ok: true, data: { status: "approved", already_resolved: false } });
    const other = await request();
    expect(await createTransferStore(losing(1)).reject(other.id, "Rechazado desde Telegram")).toMatchObject({ ok: true, data: { status: "rejected" } });
    expect(await value(db(), "(select resolution_note from public.stock_transfers where id = $1)", [other.id])).toBe("Rechazado desde Telegram");
  });

  it("is asked about once more and no longer; pressing again then says that it was done, and moves nothing", async () => {
    const { id } = await request();
    h.client = losing(9);
    expect(await approveTransfer({ transfer_id: id })).toMatchObject({ ok: false, error: { code: "DB_UNAVAILABLE" } });
    expect(asked).toHaveLength(2);
    h.client = losing(0);
    expect(await approveTransfer({ transfer_id: id })).toMatchObject({ ok: true, data: { already_resolved: true, message: expect.stringMatching(/^Ese traspaso ya estaba aprobado/) } });
    expect(await moved(id)).toEqual({ status: "approved", movements: 2 });
  });
});

it("takes a refusal for an answer: it is not asked again", async () => {
  await db().query("insert into public.feature_settings (key, shop_id, enabled, updated_by) values ('till', 1, true, 'test') on conflict (key, shop_id, baseline) do update set enabled = true");
  const { id, product } = await request(3);
  await recordSale(db(), { shopId: 1, items: [{ product_id: product, grams_sold: 1_000, price_per_kg: 2 }] });
  h.client = losing(0);
  expect(await approveTransfer({ transfer_id: id })).toMatchObject({ ok: false, error: { code: "TRANSFER_EXCEEDS_STOCK" } });
  expect(asked).toHaveLength(1);
  expect(await moved(id)).toEqual({ status: "pending", movements: 0 });
});
