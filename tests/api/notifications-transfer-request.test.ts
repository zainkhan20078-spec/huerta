import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/notifications/transfer-request/route";
import { RPC_ERRORS } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult, type QueryCall } from "../support/fake-supabase";
import { asOwner, asStaff, resetRequest } from "../support/session";

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

const TRANSFER_ID = "3f2c1a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const PRODUCT_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";
const INTERNAL_SECRET = "internal-secret-0123456789";

const transferRow = {
  id: TRANSFER_ID,
  from_shop_id: 3,
  to_shop_id: 1,
  product_id: PRODUCT_ID,
  crates_requested: 2,
  grams_amount: 20000,
  status: "pending",
  requested_by: "Caja Shop 1",
};

let tables: Record<string, FakeResult>;

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/notifications/transfer-request", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function configureTelegram(status: number): void {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:TEST");
  vi.stubEnv("TELEGRAM_OWNER_CHAT_ID", "42");
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "telegram-webhook-secret-0123");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      status === 200
        ? new Response(JSON.stringify({ ok: true, result: { message_id: 500, chat: { id: 42 }, text: "x" } }), { status })
        : new Response(JSON.stringify({ ok: false, error_code: status, description: "Forbidden: bot was blocked by the user" }), { status }),
    ),
  );
}

beforeEach(() => {
  resetRequest();
  vi.stubEnv("INTERNAL_API_SECRET", INTERNAL_SECRET);
  tables = {
    stock_transfers: { data: transferRow, error: null },
    products: { data: { name: "Tomate Daniela", default_crate_weight_grams: 10000 }, error: null },
    shops: { data: [{ id: 1, name: "Delicias" }, { id: 3, name: "Centro" }], error: null },
    v_shop_live_inventory: { data: { remaining_grams: 50000 }, error: null },
  };
  const fake = createFakeSupabase({ query: (call: QueryCall) => tables[call.table] ?? { data: null, error: { message: `unexpected table ${call.table}` } } });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/notifications/transfer-request", () => {
  it("401 without a session or the internal bearer", async () => {
    const res = await POST(post({ transfer_id: TRANSFER_ID }, { authorization: "Bearer not-the-secret" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
  });

  it("400 for a body without a transfer uuid", async () => {
    await asOwner();
    const res = await POST(post({ transfer_id: "nope" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "VALIDATION_ERROR", message: "Solicitud de aviso no válida" } });
  });

  it("403 for staff of another shop than the requesting one", async () => {
    await asStaff(2);
    const res = await POST(post({ transfer_id: TRANSFER_ID }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "FORBIDDEN", message: "Este dispositivo no tiene acceso a esta tienda." } });
  });

  it("404 for an unknown transfer", async () => {
    await asStaff(1);
    tables.stock_transfers = { data: null, error: null };
    const res = await POST(post({ transfer_id: TRANSFER_ID }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "TRANSFER_NOT_FOUND", message: RPC_ERRORS.TRANSFER_NOT_FOUND.message } });
  });

  it("internal bearer (n8n), no bot configured: 200 with NOT_CONFIGURED", async () => {
    const res = await POST(post({ transfer_id: TRANSFER_ID }, { authorization: `Bearer ${INTERNAL_SECRET}` }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ delivered: false, channel: "none", error: "NOT_CONFIGURED" });
  });

  it("the requesting till gets 200 delivered when the owner was notified", async () => {
    await asStaff(1);
    configureTelegram(200);
    const res = await POST(post({ transfer_id: TRANSFER_ID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ delivered: true, channel: "telegram" });
  });

  it("502 with the provider code when Telegram refused the message", async () => {
    await asOwner();
    configureTelegram(403);
    const res = await POST(post({ transfer_id: TRANSFER_ID }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ delivered: false, channel: "telegram", error: "TELEGRAM_API" });
  });

  it("409 when the transfer is no longer pending", async () => {
    await asOwner();
    configureTelegram(200);
    tables.stock_transfers = { data: { ...transferRow, status: "approved" }, error: null };
    const res = await POST(post({ transfer_id: TRANSFER_ID }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: { code: "TRANSFER_NOT_PENDING", message: "El traspaso ya está aprobado o rechazado." } });
  });

  it("500 NOTIFY_FAILED (logged) when the transfer cannot be read", async () => {
    await asOwner();
    configureTelegram(200);
    tables.stock_transfers = { data: null, error: { message: "timeout" } };
    const res = await POST(post({ transfer_id: TRANSFER_ID }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: { code: "NOTIFY_FAILED", message: "No se pudo preparar el aviso. Inténtalo de nuevo." } });
    const events = vi.mocked(console.error).mock.calls.map((call) => JSON.parse(String(call[0])).event);
    expect(events).toEqual(["notifications.transfer.failed", "route.failed"]);
  });
});
