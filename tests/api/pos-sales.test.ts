import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/pos/sales/route";
import { RPC_ERRORS } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult, type RpcCall } from "../support/fake-supabase";
import { asOwner, asStaff, asTablet, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const SALE_ID = "22222222-2222-4222-8222-222222222222";

const validSale = {
  sale_id: SALE_ID,
  shop_id: 1,
  payment_method: "card",
  items: [
    { product_id: PRODUCT, grams_sold: 1230, price_per_kg: 2.99 },
    { product_id: PRODUCT, grams_sold: 500, price_per_kg: 1.99 },
  ],
  sold_at: "2026-12-16T10:15:00.000Z",
  device_id: "pos-device-1",
};

function post(body: unknown): Request {
  return new Request("http://localhost/api/pos/sales", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

let rpcAnswer: (call: RpcCall) => FakeResult;
let fake: ReturnType<typeof createFakeSupabase>;

beforeEach(async () => {
  resetRequest();
  await asTablet("till-7");
  rpcAnswer = () => ({ data: { sale_id: SALE_ID, total_amount: 4.68, duplicate: false }, error: null });
  fake = createFakeSupabase({ rpc: (call) => rpcAnswer(call) });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/pos/sales", () => {
  it("401 without a session (no-store), before reading the body", async () => {
    const res = await POST(post(validSale));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
    expect(fake.rpcCalls).toEqual([]);
  });

  it("400 for invalid or malformed bodies", async () => {
    await asStaff(1);
    for (const body of ["{not json", { ...validSale, items: [] }, { ...validSale, sale_id: "nope" }, { ...validSale, items: [{ product_id: PRODUCT, grams_sold: 1.5, price_per_kg: 1 }] }]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: { code: "VALIDATION_ERROR", message: "Venta no válida" } });
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it("400 for a sale that comes to 0,00 €, before the database", async () => {
    await asStaff(1);
    const nothing = { product_id: PRODUCT, grams_sold: 5, price_per_kg: 0.99 };
    const res = await POST(post({ ...validSale, items: [nothing, { ...nothing, price_per_kg: 0 }] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "VALIDATION_ERROR", message: "Venta no válida" } });
    expect(fake.rpcCalls).toEqual([]);

    // A line that comes to nothing does not undo a sale with an amount: an offline ticket is still recorded.
    expect((await POST(post({ ...validSale, items: [...validSale.items, nothing] }))).status).toBe(200);
  });

  it("403 when a staff tablet records a sale for another shop", async () => {
    await asStaff(2);
    const res = await POST(post(validSale));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "FORBIDDEN", message: "Este dispositivo no tiene acceso a esta tienda." } });
    expect(fake.rpcCalls).toEqual([]);
  });

  it("calls record_sale with the exact contract arguments and returns the parsed result", async () => {
    await asStaff(1);
    const res = await POST(post(validSale));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ sale_id: SALE_ID, total_amount: 4.68, duplicate: false });
    expect(fake.rpcCalls).toEqual([
      {
        fn: "record_sale",
        args: {
          p_sale_id: SALE_ID,
          p_shop_id: 1,
          p_payment_method: "card",
          p_items: [
            { product_id: PRODUCT, grams_sold: 1230, price_per_kg: 2.99 },
            { product_id: PRODUCT, grams_sold: 500, price_per_kg: 1.99 },
          ],
          p_sold_at: "2026-12-16T10:15:00.000Z",
          p_device_id: "till-7",
        },
      },
    ]);
  });

  it("takes the tablet's name from its cookie, said or not; the owner may record for any shop; replays answer 200 duplicate", async () => {
    await asOwner();
    rpcAnswer = () => ({ data: { sale_id: SALE_ID, total_amount: 4.68, duplicate: true }, error: null });
    const { device_id: _omit, ...noDevice } = validSale;
    void _omit;
    const res = await POST(post({ ...noDevice, shop_id: 3 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sale_id: SALE_ID, total_amount: 4.68, duplicate: true });
    const args = fake.rpcCalls[0].args as Record<string, unknown>;
    expect(args.p_shop_id).toBe(3);
    expect(args.p_device_id).toBe("till-7");
  });

  it("answers record_sale's own codes with their table status, so the till parks them (4xx)", async () => {
    await asStaff(1);
    for (const code of ["SALE_ID_CONFLICT", "SALE_TOO_OLD", "UNKNOWN_PRODUCT", "INVALID_PAYLOAD", "SHOP_NOT_FOUND"] as const) {
      rpcAnswer = () => ({ data: null, error: { message: code, code: "P0001" } });
      const res = await POST(post(validSale));
      expect(res.status, code).toBe(RPC_ERRORS[code].status);
      expect(await res.json()).toEqual({ error: { code, message: RPC_ERRORS[code].message } });
    }
    expect(console.error).not.toHaveBeenCalled();
  });

  it("answers 503 DB_UNAVAILABLE (retryable, logged) for database failures and malformed results", async () => {
    await asStaff(1);
    rpcAnswer = () => ({ data: null, error: { message: "canceling statement due to statement timeout", code: "57014" } });
    let res = await POST(post(validSale));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "DB_UNAVAILABLE", message: "No se pudo acceder a la base de datos. Inténtalo de nuevo." } });

    rpcAnswer = () => ({ data: { weird: true }, error: null });
    res = await POST(post(validSale));
    expect(res.status).toBe(503);
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});
