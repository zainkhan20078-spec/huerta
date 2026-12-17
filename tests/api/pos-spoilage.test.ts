import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/pos/spoilage/route";
import { RPC_ERRORS } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult, type RpcCall } from "../support/fake-supabase";
import { asOwner, asStaff, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "44444444-4444-4444-8444-444444444444";
const validSpoilage = { event_id: EVENT_ID, shop_id: 1, product_id: PRODUCT, grams: 1250 };

function post(body: unknown): Request {
  return new Request("http://localhost/api/pos/spoilage", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

let rpcAnswer: (call: RpcCall) => FakeResult;
let fake: ReturnType<typeof createFakeSupabase>;

beforeEach(() => {
  resetRequest();
  rpcAnswer = () => ({ data: { ledger_id: 9001, duplicate: false, remaining_grams: 8750 }, error: null });
  fake = createFakeSupabase({ rpc: (call) => rpcAnswer(call) });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/pos/spoilage (merma)", () => {
  it("401 without a session even for a malformed body (authenticate before parsing)", async () => {
    const res = await POST(post("{not json"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
  });

  it("403 when a staff tablet writes off stock of another shop", async () => {
    await asStaff(2);
    const res = await POST(post(validSpoilage));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "FORBIDDEN", message: "Este dispositivo no tiene acceso a esta tienda." } });
    expect(fake.rpcCalls).toEqual([]);
  });

  it("400 for malformed or out-of-range bodies", async () => {
    await asStaff(1);
    for (const body of [
      "{not json",
      { ...validSpoilage, event_id: "nope" },
      { ...validSpoilage, product_id: "x" },
      { ...validSpoilage, shop_id: 9 },
      { ...validSpoilage, grams: 0 },
      { ...validSpoilage, grams: 100_001 },
      { ...validSpoilage, grams: 12.5 },
      { ...validSpoilage, note: "x".repeat(201) },
    ]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "VALIDATION_ERROR", message: "Merma no válida" } });
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it("201: calls record_spoilage with the contract arguments and returns its result", async () => {
    await asStaff(1);
    const res = await POST(post({ ...validSpoilage, note: "  hojas podridas " }));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ ledger_id: 9001, duplicate: false, remaining_grams: 8750 });
    expect(fake.rpcCalls).toEqual([{ fn: "record_spoilage", args: { p_event_id: EVENT_ID, p_shop_id: 1, p_product_id: PRODUCT, p_grams: 1250, p_note: "hojas podridas" } }]);
  });

  it("omits a blank note; the owner may write off any shop; a replay answers 200 duplicate (bigints as strings)", async () => {
    await asOwner();
    rpcAnswer = () => ({ data: { ledger_id: "9001", duplicate: true, remaining_grams: "-250" }, error: null });
    const res = await POST(post({ ...validSpoilage, shop_id: 3, note: "   " }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ledger_id: 9001, duplicate: true, remaining_grams: -250 });
    const args = fake.rpcCalls[0].args as Record<string, unknown>;
    expect(args.p_shop_id).toBe(3);
    expect("p_note" in args).toBe(false);
  });

  it("answers record_spoilage's own codes with their table status and message", async () => {
    await asStaff(1);
    for (const code of ["INVALID_PAYLOAD", "SHOP_NOT_FOUND", "UNKNOWN_PRODUCT", "SPOILAGE_ID_CONFLICT"] as const) {
      rpcAnswer = () => ({ data: null, error: { message: code, code: "P0001" } });
      const res = await POST(post(validSpoilage));
      expect(res.status, code).toBe(RPC_ERRORS[code].status);
      expect(await res.json()).toEqual({ error: { code, message: RPC_ERRORS[code].message } });
    }
  });

  it("503 DB_UNAVAILABLE for database failures and malformed results (the till may retry the same event_id)", async () => {
    await asStaff(1);
    rpcAnswer = () => ({ data: null, error: { message: "connection reset", code: "08006" } });
    let res = await POST(post(validSpoilage));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "DB_UNAVAILABLE", message: "No se pudo acceder a la base de datos. Inténtalo de nuevo." } });

    rpcAnswer = () => ({ data: { weird: true }, error: null });
    res = await POST(post(validSpoilage));
    expect(res.status).toBe(503);
  });
});
