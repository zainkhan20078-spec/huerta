import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransferStore } from "@/lib/bot/transfer-store";
import { DbError } from "@/lib/supabase/read";
import { createFakeSupabase, opArgs, TRANSFER_ID, transferResult } from "./support/fakes";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => vi.restoreAllMocks());

describe("Supabase TransferStore", () => {
  it("calls approve_stock_transfer and Zod-parses the jsonb (numeric strings accepted)", async () => {
    const fake = createFakeSupabase({
      rpc: { approve_stock_transfer: () => ({ data: { ...transferResult(), grams_amount: "20000", from_shop_id: "3" }, error: null }) },
    });
    const res = await createTransferStore(fake.client).approve(TRANSFER_ID);
    expect(fake.rpcCalls).toEqual([{ name: "approve_stock_transfer", args: { transfer_id: TRANSFER_ID } }]);
    expect(res).toEqual({ ok: true, data: { ...transferResult(), grams_amount: 20000, from_shop_id: 3 } });
  });

  it("maps the transfer codes the RPC raises (§3.6); anything else is RPC_ERROR, logged", async () => {
    const make = (message: string, code = "P0001") =>
      createTransferStore(createFakeSupabase({ rpc: { approve_stock_transfer: () => ({ data: null, error: { message, code } }) } }).client);
    expect(await make("TRANSFER_NOT_FOUND").approve(TRANSFER_ID)).toEqual({ ok: false, code: "TRANSFER_NOT_FOUND" });
    expect(await make("TRANSFER_ALREADY_REJECTED").approve(TRANSFER_ID)).toEqual({ ok: false, code: "TRANSFER_ALREADY_REJECTED" });
    expect(await make("TRANSFER_ALREADY_APPROVED").approve(TRANSFER_ID)).toEqual({ ok: false, code: "TRANSFER_ALREADY_APPROVED" });
    expect(console.error).not.toHaveBeenCalled();
    expect(await make("SHOP_NOT_FOUND").approve(TRANSFER_ID)).toEqual({ ok: false, code: "RPC_ERROR" });
    expect(await make("connection reset", "08006").approve(TRANSFER_ID)).toEqual({ ok: false, code: "RPC_ERROR" });
    expect(JSON.parse(String(vi.mocked(console.error).mock.calls[1][0]))).toMatchObject({ event: "bot.transfer_rpc_failed", rpc: "approve_stock_transfer", err: { name: "DbError" } });
  });

  it("passes on how much the giving shop has when an approval would take it below zero", async () => {
    const shortfall = { shop: "Delicias", product: "Kiwi", available_grams: 5_000, requested_grams: 50_000, crate_grams: 5_000 };
    const error = { message: "TRANSFER_EXCEEDS_STOCK", code: "P0001", details: JSON.stringify(shortfall) };
    const fake = createFakeSupabase({ rpc: { approve_stock_transfer: () => ({ data: null, error }) } });
    expect(await createTransferStore(fake.client).approve(TRANSFER_ID)).toEqual({ ok: false, code: "TRANSFER_EXCEEDS_STOCK", shortfall });
  });

  it("refuses jsonb results that do not match the contract", async () => {
    const fake = createFakeSupabase({ rpc: { approve_stock_transfer: () => ({ data: { transfer_id: TRANSFER_ID }, error: null }) } });
    expect(await createTransferStore(fake.client).approve(TRANSFER_ID)).toEqual({ ok: false, code: "RPC_ERROR" });
  });

  it("passes the rejection reason", async () => {
    const fake = createFakeSupabase({
      rpc: { reject_stock_transfer: () => ({ data: transferResult({ status: "rejected" }), error: null }) },
    });
    await createTransferStore(fake.client).reject(TRANSFER_ID, "Rechazado desde Telegram");
    expect(fake.rpcCalls[0]).toEqual({ name: "reject_stock_transfer", args: { transfer_id: TRANSFER_ID, p_reason: "Rechazado desde Telegram" } });
  });

  it("claims webhook events and surfaces DB failures", async () => {
    const ok = createFakeSupabase({ rpc: { claim_webhook_event: () => ({ data: false, error: null }) } });
    expect(await createTransferStore(ok.client).claimWebhookEvent("telegram", "1001")).toBe(false);
    expect(ok.rpcCalls[0].args).toEqual({ p_source: "telegram", p_event_id: "1001" });

    const down = createFakeSupabase({ rpc: { claim_webhook_event: () => ({ data: null, error: { message: "timeout" } }) } });
    await expect(createTransferStore(down.client).claimWebhookEvent("twilio", "SM1")).rejects.toBeInstanceOf(DbError);
  });

  it("looks up pending transfers by uuid range for a code", async () => {
    const fake = createFakeSupabase({ from: { stock_transfers: () => ({ data: [{ id: TRANSFER_ID }], error: null }) } });
    expect(await createTransferStore(fake.client).findPendingIdsByPrefix("3f2c1a4b")).toEqual([TRANSFER_ID]);
    const q = fake.queries[0];
    expect(opArgs(q, "eq")).toEqual(["status", "pending"]);
    expect(opArgs(q, "gte")).toEqual(["id", "3f2c1a4b-0000-0000-0000-000000000000"]);
    expect(opArgs(q, "lte")).toEqual(["id", "3f2c1a4b-ffff-ffff-ffff-ffffffffffff"]);
    expect(await createTransferStore(fake.client).findPendingIdsByPrefix("nothex!!")).toEqual([]);
  });

  it("loads the 3 shop names, falling back to the spec labels (logged) when the read fails", async () => {
    const ok = createFakeSupabase({ from: { shops: () => ({ data: [{ id: 1, name: "Delicias" }], error: null }) } });
    expect(await createTransferStore(ok.client).shopNames()).toEqual([
      { id: 1, name: "Delicias" },
      { id: 2, name: "Shop 2" },
      { id: 3, name: "Shop 3" },
    ]);
    const bad = createFakeSupabase({ from: { shops: () => ({ data: null, error: { message: "x" } }) } });
    expect(await createTransferStore(bad.client).shopNames()).toEqual([
      { id: 1, name: "Shop 1" },
      { id: 2, name: "Shop 2" },
      { id: 3, name: "Shop 3" },
    ]);
    expect(JSON.parse(String(vi.mocked(console.warn).mock.calls[0][0]))).toMatchObject({ event: "shops.names_unavailable", source: "bot" });
  });
});
