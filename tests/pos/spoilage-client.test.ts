import { describe, expect, it, vi } from "vitest";
import type { Product } from "@/lib/contracts";
import { applyLedgerToCatalog, catalogFromSnapshot, stockGrams } from "@/lib/pos/catalog";
import { SpoilageRequestSchema, SpoilageResponseSchema } from "@/lib/pos/schemas";
import {
  SPOILAGE_ENDPOINT,
  SPOILAGE_OFFLINE_MESSAGE,
  SPOILAGE_TIMEOUT_MS,
  spoilageLedgerEvent,
  spoilageRecordedMessage,
  spoilageSummary,
  submitSpoilage,
} from "@/lib/pos/spoilage-client";

const EVENT = "5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e";
const PRODUCT = "4b6f2c1e-8d3a-4f5b-9c7d-1e2f3a4b5c6d";
const INPUT = { event_id: EVENT, shop_id: 1, product_id: PRODUCT, grams: 1250 } as const;

type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("SpoilageRequestSchema / SpoilageResponseSchema", () => {
  it("accepts 1..100 000 g, trims the note and caps it at 200 characters", () => {
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, grams: 1 }).success).toBe(true);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, grams: 100_000 }).success).toBe(true);
    for (const grams of [0, -5, 100_001, 1.5]) expect(SpoilageRequestSchema.safeParse({ ...INPUT, grams }).success).toBe(false);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, event_id: "nope" }).success).toBe(false);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, shop_id: 4 }).success).toBe(false);
    expect(SpoilageRequestSchema.parse({ ...INPUT, note: "  podrida  " }).note).toBe("podrida");
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, note: "x".repeat(200) }).success).toBe(true);
    expect(SpoilageRequestSchema.safeParse({ ...INPUT, note: "x".repeat(201) }).success).toBe(false);
  });

  it("parses the RPC jsonb (bigints may arrive as strings; the balance may be negative)", () => {
    expect(SpoilageResponseSchema.parse({ ledger_id: "9007", duplicate: false, remaining_grams: "-250" })).toEqual({ ledger_id: 9007, duplicate: false, remaining_grams: -250 });
    expect(SpoilageResponseSchema.safeParse({ ledger_id: 0, duplicate: false, remaining_grams: 1 }).success).toBe(false);
  });
});

describe("submitSpoilage", () => {
  it("posts the validated body with a deadline and parses the answer", async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => jsonResponse(201, { ledger_id: 4242, duplicate: false, remaining_grams: 8750 }));
    const r = await submitSpoilage(INPUT, { online: true, fetchImpl });
    expect(r).toEqual({ ok: true, data: { ledger_id: 4242, duplicate: false, remaining_grams: 8750 } });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(SPOILAGE_ENDPOINT);
    expect(init.method).toBe("POST");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init.body))).toEqual(INPUT);
  });

  it("is online-only: no request when the browser is offline", async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => jsonResponse(201, {}));
    const r = await submitSpoilage(INPUT, { online: false, fetchImpl });
    expect(r).toEqual({ ok: false, status: null, code: "OFFLINE", message: SPOILAGE_OFFLINE_MESSAGE });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects invalid input without calling the network", async () => {
    const fetchImpl = vi.fn<FetchFn>(async () => jsonResponse(201, {}));
    expect((await submitSpoilage({ ...INPUT, grams: 0 }, { fetchImpl })).ok).toBe(false);
    expect((await submitSpoilage({ ...INPUT, grams: 100_001 }, { fetchImpl })).ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps network failures to the Spanish offline message and timeouts to a safe-retry message", async () => {
    const down = await submitSpoilage(INPUT, {
      fetchImpl: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    expect(down).toEqual({ ok: false, status: null, code: "NETWORK", message: SPOILAGE_OFFLINE_MESSAGE });
    expect(SPOILAGE_OFFLINE_MESSAGE).toMatch(/^Sin conexión/);

    // AbortSignal.timeout runs on Node's own timers, so the 10 s deadline is shortened to a real 10 ms one.
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    const deadline = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => realTimeout(10));
    try {
      const slow = await submitSpoilage(INPUT, {
        fetchImpl: (_url, init) => new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
      });
      expect(deadline).toHaveBeenCalledWith(SPOILAGE_TIMEOUT_MS);
      expect(slow).toEqual({ ok: false, status: null, code: "TIMEOUT", message: "La red no responde. Vuelve a tocar «Registrar merma»: no se descontará dos veces." });
    } finally {
      deadline.mockRestore();
    }
  });

  it("surfaces API errors, non-JSON errors and malformed success bodies", async () => {
    const conflict = await submitSpoilage(INPUT, { fetchImpl: async () => jsonResponse(409, { error: { code: "SPOILAGE_ID_CONFLICT", message: "Ya registrada" } }) });
    expect(conflict).toEqual({ ok: false, status: 409, code: "SPOILAGE_ID_CONFLICT", message: "Ya registrada" });
    const html = await submitSpoilage(INPUT, { fetchImpl: async () => new Response("<html>bad gateway</html>", { status: 502 }) });
    expect(html).toMatchObject({ ok: false, status: 502, code: "HTTP_502" });
    const bad = await submitSpoilage(INPUT, { fetchImpl: async () => jsonResponse(201, { ledger_id: "x" }) });
    expect(bad).toMatchObject({ ok: false, status: 201, code: "INVALID_RESPONSE" });
  });

  it("a retry reuses the same event_id (idempotent on the server)", async () => {
    const bodies: unknown[] = [];
    let attempt = 0;
    const fetchImpl: FetchFn = async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)));
      attempt += 1;
      if (attempt === 1) throw new TypeError("Failed to fetch");
      return jsonResponse(200, { ledger_id: 7, duplicate: true, remaining_grams: 100 });
    };
    expect((await submitSpoilage(INPUT, { fetchImpl })).ok).toBe(false);
    const second = await submitSpoilage(INPUT, { fetchImpl });
    expect(second).toEqual({ ok: true, data: { ledger_id: 7, duplicate: true, remaining_grams: 100 } });
    expect(bodies).toEqual([INPUT, INPUT]);
  });
});

describe("merma helpers", () => {
  it("formats the confirmation line and the till's message once stored", () => {
    expect(spoilageSummary(1250, "Lechuga", "Shop 1")).toBe("1,250 kg de Lechuga (Shop 1)");
    const target = { eventId: EVENT, grams: 250, product: { id: PRODUCT, name: "Lechuga" } as Product };
    expect(spoilageRecordedMessage(target, { ledger_id: 1, duplicate: false, remaining_grams: 0 })).toBe("Merma registrada: 0,250 kg de Lechuga.");
    expect(spoilageRecordedMessage(target, { ledger_id: 1, duplicate: true, remaining_grams: 0 })).toBe("Merma registrada: 0,250 kg de Lechuga (ya estaba registrada).");
  });

  it("builds the ledger row to apply locally; the Realtime INSERT with the same id is then ignored", () => {
    const event = spoilageLedgerEvent(INPUT, { ledger_id: 101, duplicate: false, remaining_grams: 8750 });
    expect(event).toEqual({ id: 101, shop_id: 1, product_id: PRODUCT, grams_delta: -1250 });

    let s = catalogFromSnapshot({ products: [], inventory: [{ shop_id: 1, product_id: PRODUCT, remaining_grams: 10_000, remaining_crates: 1 }], max_ledger_id: 100, transfers: [] });
    s = applyLedgerToCatalog(s, event);
    expect(stockGrams(s.inventory, 1, PRODUCT)).toBe(8_750);
    expect(applyLedgerToCatalog(s, event)).toBe(s); // Realtime redelivery / duplicate replay
  });
});
