import { afterEach, describe, expect, it, vi } from "vitest";
import { weightIndicator } from "@/components/pos/WeightDisplay";
import { TransferRequestResponseSchema } from "@/lib/contracts";
import { randomUuid } from "@/lib/pos/device";
import { describeNotification, submitTransferRequest, TRANSFER_TIMEOUT_MS, TRANSFERS_ENDPOINT, transferRequestedMessage } from "@/lib/pos/transfer-client";
import { REALTIME_TOKEN_ENDPOINT, RealtimeTokenSource } from "@/lib/supabase/browser";

const PRODUCT = "4b6f2c1e-8d3a-4f5b-9c7d-1e2f3a4b5c6d";
const TRANSFER = {
  id: "9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d",
  from_shop_id: 2,
  to_shop_id: 1,
  product_id: PRODUCT,
  crates_requested: 3,
  grams_amount: 30000,
  status: "pending",
  requested_at: "2026-12-16T09:00:00+00:00",
  resolved_at: null,
  requested_by: "Caja Shop 1",
  resolution_note: null,
};
const INPUT = { from_shop_id: 2, to_shop_id: 1, product_id: PRODUCT, crates_requested: 3 } as const;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("submitTransferRequest", () => {
  it("posts the validated body and parses a successful answer", async () => {
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(201, { transfer: TRANSFER, duplicate: false, notification: { delivered: true, channel: "telegram" } }),
    );
    const r = await submitTransferRequest(INPUT, fetchImpl);
    expect(r.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(TRANSFERS_ENDPOINT);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(INPUT);
    if (r.ok) expect(r.data.transfer.crates_requested).toBe(3);
  });

  it("rejects invalid input without calling the network", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(201, {}));
    const r = await submitTransferRequest({ ...INPUT, to_shop_id: 2 }, fetchImpl);
    expect(r).toMatchObject({ ok: false, code: "VALIDATION_ERROR", status: null });
    const tooMany = await submitTransferRequest({ ...INPUT, crates_requested: 51 }, fetchImpl);
    expect(tooMany.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("always sends a deadline so the non-dismissible modal cannot hang the till", async () => {
    const fetchImpl = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () =>
      jsonResponse(201, { transfer: TRANSFER, duplicate: false, notification: { delivered: true, channel: "telegram" } }),
    );
    await submitTransferRequest(INPUT, fetchImpl);
    const init = fetchImpl.mock.calls[0][1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(TRANSFER_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
  });

  it("ends a hung request with a TIMEOUT that says a retry is safe", async () => {
    // AbortSignal.timeout runs on Node's own timers, so the 15 s deadline is shortened to a real 10 ms one.
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const deadline = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => realTimeout(10));
    // A half-open connection: never answers, only rejects when the request's signal aborts.
    const hung = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const r = await submitTransferRequest(INPUT, hung);
    expect(deadline).toHaveBeenCalledWith(TRANSFER_TIMEOUT_MS);
    expect(r).toEqual({ ok: false, status: null, code: "TIMEOUT", message: "La red no responde. Inténtalo de nuevo: si ya se envió, no se duplicará." });
  });

  it("maps network failures to a Spanish offline message", async () => {
    const r = await submitTransferRequest(INPUT, async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(r).toMatchObject({ ok: false, code: "NETWORK", status: null });
    if (!r.ok) expect(r.message).toMatch(/Sin conexión/);
  });

  it("surfaces the API error body", async () => {
    const r = await submitTransferRequest(INPUT, async () => jsonResponse(403, { error: { code: "FORBIDDEN", message: "Sin acceso a esta tienda" } }));
    expect(r).toEqual({ ok: false, status: 403, code: "FORBIDDEN", message: "Sin acceso a esta tienda" });
  });

  it("handles non-JSON errors and malformed success bodies", async () => {
    const html = await submitTransferRequest(INPUT, async () => new Response("<html>bad gateway</html>", { status: 502 }));
    expect(html).toMatchObject({ ok: false, status: 502, code: "HTTP_502" });
    const bad = await submitTransferRequest(INPUT, async () => jsonResponse(201, { transfer: { id: "x" } }));
    expect(bad).toMatchObject({ ok: false, status: 201, code: "INVALID_RESPONSE" });
  });
});

describe("describeNotification", () => {
  it("names the delivery channel or asks to call the owner", () => {
    expect(describeNotification({ delivered: true, channel: "whatsapp" })).toMatch(/WhatsApp/);
    expect(describeNotification({ delivered: true, channel: "telegram" })).toMatch(/Telegram/);
    expect(describeNotification({ delivered: false, channel: "none", error: "x" })).toMatch(/llámale/);
  });
});

describe("transferRequestedMessage", () => {
  it("is the till's confirmation: crates in Spanish plural, source shop, repeat and alert status", () => {
    const one = TransferRequestResponseSchema.parse({ transfer: { ...TRANSFER, crates_requested: 1 }, duplicate: false, notification: { delivered: true, channel: "telegram" } });
    expect(transferRequestedMessage(one, "Tomate", "Shop 2")).toBe("Traspaso pedido: 1 caja de Tomate desde Shop 2. Aviso enviado al encargado por Telegram.");
    const again = TransferRequestResponseSchema.parse({ transfer: TRANSFER, duplicate: true, notification: { delivered: false, channel: "none" } });
    expect(transferRequestedMessage(again, "Tomate", "Shop 2")).toBe(
      "Traspaso pedido: 3 cajas de Tomate desde Shop 2. Ya lo habías pedido hace un momento. No se pudo avisar al encargado automáticamente: llámale para que lo apruebe.",
    );
  });
});

describe("RealtimeTokenSource", () => {
  const NOW = 1_000_000;
  const tokenFetch = (respond: () => Response) => vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => respond());

  it("fetches a token once and reuses it until a minute before it expires", async () => {
    let now = NOW;
    const fetchImpl = tokenFetch(() => jsonResponse(200, { token: "jwt-1", expires_at: NOW + 3_600 }));
    const tokens = new RealtimeTokenSource({ fetchImpl, nowSeconds: () => now });
    expect(await tokens.get()).toBe("jwt-1");
    expect(await tokens.get()).toBe("jwt-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(REALTIME_TOKEN_ENDPOINT);
    now = NOW + 3_541;
    await tokens.get();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(tokens.available()).toBe(true);
  });

  it("501 (no realtime auth on the server): null for good, never asks again, the till polls", async () => {
    const fetchImpl = tokenFetch(() => jsonResponse(501, { error: { code: "REALTIME_NOT_CONFIGURED", message: "Realtime no configurado" } }));
    const tokens = new RealtimeTokenSource({ fetchImpl, nowSeconds: () => NOW });
    expect(await tokens.get()).toBeNull();
    expect(await tokens.get()).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(tokens.available()).toBe(false);
  });

  it("401 (session expired) is not swallowed: realtime is off until a token is issued again", async () => {
    let status = 401;
    const fetchImpl = tokenFetch(() =>
      status === 401 ? jsonResponse(401, { error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } }) : jsonResponse(200, { token: "jwt-2", expires_at: NOW + 3_600 }),
    );
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const tokens = new RealtimeTokenSource({ fetchImpl, nowSeconds: () => NOW });
    await expect(tokens.get()).rejects.toThrow("UNAUTHENTICATED");
    expect(tokens.available()).toBe(false);

    // After the PIN is entered again, the next request recovers realtime.
    status = 200;
    expect(await tokens.get()).toBe("jwt-2");
    expect(tokens.available()).toBe(true);
  });

  it("transient failures reject (realtime-js then keeps its current token) without turning realtime off", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const offline = new RealtimeTokenSource({
      fetchImpl: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await expect(offline.get()).rejects.toThrow("NETWORK");
    expect(offline.available()).toBe(true);
    const broken = new RealtimeTokenSource({ fetchImpl: async () => jsonResponse(200, { token: "" }) });
    await expect(broken.get()).rejects.toThrow("INVALID_RESPONSE");
    expect(broken.available()).toBe(true);
  });
});

describe("randomUuid", () => {
  it("returns RFC 4122 v4 ids accepted by the sale schema", () => {
    const re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const a = randomUuid();
    expect(a).toMatch(re);
    expect(randomUuid()).not.toBe(a);
  });

  it("falls back to getRandomValues when randomUUID is unavailable (non-secure context)", () => {
    // Shadow the prototype method with an own property, then remove it again.
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      expect(typeof globalThis.crypto.randomUUID).toBe("undefined");
      expect(randomUuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      Reflect.deleteProperty(globalThis.crypto, "randomUUID");
    }
    expect(typeof globalThis.crypto.randomUUID).toBe("function");
  });
});

describe("weightIndicator", () => {
  const base = { status: "connected" as const, stable: true, overload: false, stale: false };
  it("reports stable, unstable, overload and no signal", () => {
    expect(weightIndicator(base)).toBe("stable");
    expect(weightIndicator({ ...base, stable: false })).toBe("unstable");
    expect(weightIndicator({ ...base, overload: true })).toBe("overload");
    expect(weightIndicator({ ...base, stale: true })).toBe("no-signal");
    expect(weightIndicator({ ...base, status: "idle" })).toBe("no-signal");
    expect(weightIndicator({ ...base, status: "simulated" })).toBe("stable");
  });
});
