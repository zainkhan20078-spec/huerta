import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/pos/transfers/route";
import { MAX_CRATES_PER_TRANSFER } from "@/lib/contracts";
import type { NotifyResult } from "@/lib/notifications/transfer";
import { RPC_ERRORS } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult, type RpcCall } from "../support/fake-supabase";
import { asOwner, asStaff, resetRequest } from "../support/session";

const mocks = vi.hoisted(() => ({ notify: vi.fn() }));

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));
// The owner notification has its own tests (tests/automation/notify.test.ts); here only its result matters.
vi.mock("@/lib/notifications/transfer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/transfer")>()),
  notifyTransferRequest: mocks.notify,
}));

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const TRANSFER_ID = "33333333-3333-4333-8333-333333333333";

const transferRow = {
  id: TRANSFER_ID,
  from_shop_id: 3,
  to_shop_id: 1,
  product_id: PRODUCT,
  crates_requested: 2,
  grams_amount: 20_000,
  status: "pending",
  requested_at: "2026-12-16T10:00:00.000Z",
  resolved_at: null,
  requested_by: "Caja Shop 1",
  resolution_note: null,
  notified_at: null,
  notification_channel: null,
  notification_message_ref: null,
};

const validTransfer = { from_shop_id: 3, to_shop_id: 1, product_id: PRODUCT, crates_requested: 2 };

function post(body: unknown): Request {
  return new Request("http://localhost/api/pos/transfers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

let rpcAnswer: (call: RpcCall) => FakeResult;
let fake: ReturnType<typeof createFakeSupabase>;

beforeEach(() => {
  resetRequest();
  rpcAnswer = () => ({ data: { transfer: transferRow, duplicate: false }, error: null });
  fake = createFakeSupabase({ rpc: (call) => rpcAnswer(call) });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  mocks.notify.mockReset();
  mocks.notify.mockResolvedValue({ delivered: true, channel: "telegram" } satisfies NotifyResult);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/pos/transfers", () => {
  it("401 without a session", async () => {
    const res = await POST(post(validTransfer));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
  });

  it("400 when from and to are the same shop or crates are out of range", async () => {
    await asStaff(1);
    for (const body of [
      { ...validTransfer, from_shop_id: 1 },
      { ...validTransfer, crates_requested: 0 },
      { ...validTransfer, crates_requested: MAX_CRATES_PER_TRANSFER + 1 },
    ]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "VALIDATION_ERROR", message: "Solicitud de traspaso no válida" } });
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it("403 when staff request stock INTO another shop", async () => {
    await asStaff(2);
    const res = await POST(post(validTransfer));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "FORBIDDEN", message: "Este dispositivo no tiene acceso a esta tienda." } });
    expect(fake.rpcCalls).toEqual([]);
  });

  it("201: inserts the pending request, notifies the owner and returns TransferRequestResponse", async () => {
    await asStaff(1);
    const res = await POST(post(validTransfer));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(fake.rpcCalls).toEqual([
      { fn: "request_stock_transfer", args: { p_from_shop_id: 3, p_to_shop_id: 1, p_product_id: PRODUCT, p_crates_requested: 2, p_requested_by: "Caja Shop 1" } },
    ]);
    expect(mocks.notify).toHaveBeenCalledWith(TRANSFER_ID);
    const body = await res.json();
    expect(body.duplicate).toBe(false);
    expect(body.notification).toEqual({ delivered: true, channel: "telegram" });
    expect(body.transfer.id).toBe(TRANSFER_ID);
    expect("notification_message_ref" in body.transfer).toBe(false);
  });

  it("double-tap replay: no second notification, reports the original delivery", async () => {
    await asStaff(1);
    rpcAnswer = () => ({ data: { transfer: { ...transferRow, notified_at: "2026-12-16T10:00:01.000Z", notification_channel: "whatsapp" }, duplicate: true }, error: null });
    const res = await POST(post(validTransfer));
    expect(res.status).toBe(200);
    expect(mocks.notify).not.toHaveBeenCalled();
    expect((await res.json()).notification).toEqual({ delivered: true, channel: "whatsapp" });
  });

  it("still succeeds when the owner could not be notified, and says why", async () => {
    await asOwner();
    mocks.notify.mockResolvedValueOnce({ delivered: false, reason: "not_configured" } satisfies NotifyResult);
    let res = await POST(post(validTransfer));
    expect(res.status).toBe(201);
    expect((await res.json()).notification).toEqual({ delivered: false, channel: "none", error: "NOT_CONFIGURED" });

    mocks.notify.mockResolvedValueOnce({ delivered: false, reason: "provider", provider: "telegram", code: "TELEGRAM_API" } satisfies NotifyResult);
    res = await POST(post(validTransfer));
    expect(res.status).toBe(201);
    expect((await res.json()).notification).toEqual({ delivered: false, channel: "telegram", error: "TELEGRAM_API" });
  });

  it("answers the RPC's own codes with their table status; database failures with 503", async () => {
    await asStaff(1);
    rpcAnswer = () => ({ data: null, error: { message: "UNKNOWN_PRODUCT", code: "P0001" } });
    let res = await POST(post(validTransfer));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "UNKNOWN_PRODUCT", message: RPC_ERRORS.UNKNOWN_PRODUCT.message } });

    rpcAnswer = () => ({ data: null, error: { message: "connection reset", code: "08006" } });
    res = await POST(post(validTransfer));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("DB_UNAVAILABLE");
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
