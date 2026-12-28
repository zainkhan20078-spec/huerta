import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/webhooks/bot/route";
import { computeTwilioSignature } from "@/lib/bot/whatsapp";
import { getServiceClient } from "@/lib/supabase/server";
import { createFakeSupabase, type FakeResult, type RpcCall } from "../support/fake-supabase";

vi.mock("@/lib/supabase/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/server")>()), getServiceClient: vi.fn() }));

const WEBHOOK_SECRET = "telegram-webhook-secret-0123";
const TWILIO_TOKEN = "twilio-auth-token";
const OWNER_CHAT = 42;
const TRANSFER_ID = "3f2c1a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const PRODUCT_ID = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d";

const resolution = {
  transfer_id: TRANSFER_ID,
  status: "approved",
  from_shop_id: 3,
  to_shop_id: 1,
  product_id: PRODUCT_ID,
  product_name: "Tomate Daniela",
  crates_requested: 2,
  grams_amount: 20000,
  already_resolved: false,
  from_remaining_grams: 30000,
  to_remaining_grams: 25000,
};

function callbackUpdate(data = `approve:${TRANSFER_ID}`) {
  return {
    update_id: 1001,
    callback_query: {
      id: "cbq-1",
      from: { id: OWNER_CHAT, is_bot: false, first_name: "Jefe" },
      message: { message_id: 77, date: 1765900000, chat: { id: OWNER_CHAT, type: "private" }, text: "Shop 1 pide 2 cajas de Tomate Daniela a Shop 3" },
      data,
    },
  };
}

function telegramRequest(body: unknown, secret: string | null = WEBHOOK_SECRET): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret !== null) headers["x-telegram-bot-api-secret-token"] = secret;
  return new Request("https://frut.example.com/api/webhooks/bot", { method: "POST", headers, body: JSON.stringify(body) });
}

const TWILIO_URL = "https://frut.example.com/api/webhooks/bot";
const twilioParams: Array<[string, string]> = [
  ["AccountSid", `AC${"0".repeat(32)}`],
  ["Body", "APROBAR 3f2c1a4b"],
  ["From", "whatsapp:+34600000000"],
  ["MessageSid", `SM${"1".repeat(32)}`],
  ["To", "whatsapp:+14155238886"],
];

function twilioRequest(signature: string): Request {
  return new Request(TWILIO_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
    body: new URLSearchParams(twilioParams).toString(),
  });
}

/** Telegram Bot API stand-in on global fetch (the route builds its own client). */
function stubTelegram() {
  const methods: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const method = String(input).split("/").pop() ?? "";
      methods.push(method);
      const result = method === "answerCallbackQuery" ? true : { message_id: 500, chat: { id: OWNER_CHAT }, text: "x" };
      return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  return methods;
}

let rpcAnswer: (call: RpcCall) => FakeResult;
let fake: ReturnType<typeof createFakeSupabase>;

beforeEach(() => {
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:TEST");
  vi.stubEnv("TELEGRAM_OWNER_CHAT_ID", String(OWNER_CHAT));
  vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", WEBHOOK_SECRET);
  vi.stubEnv("TWILIO_ACCOUNT_SID", `AC${"0".repeat(32)}`);
  vi.stubEnv("TWILIO_AUTH_TOKEN", TWILIO_TOKEN);
  vi.stubEnv("TWILIO_WHATSAPP_FROM", "whatsapp:+14155238886");
  vi.stubEnv("OWNER_WHATSAPP_TO", "whatsapp:+34600000000");
  vi.stubEnv("PUBLIC_BASE_URL", "https://frut.example.com");
  rpcAnswer = (call) => (call.fn === "claim_webhook_event" ? { data: true, error: null } : { data: resolution, error: null });
  fake = createFakeSupabase({ rpc: (call) => rpcAnswer(call), query: () => ({ data: [{ id: 1, name: "Delicias" }, { id: 3, name: "Centro" }], error: null }) });
  vi.mocked(getServiceClient).mockReturnValue(fake.client);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("POST /api/webhooks/bot", () => {
  it("401 without a provider header", async () => {
    const res = await POST(new Request(TWILIO_URL, { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "No autorizado." } });
  });

  it("401 for a wrong Telegram secret, with the store untouched", async () => {
    const methods = stubTelegram();
    const res = await POST(telegramRequest(callbackUpdate(), "wrong-secret-wrong-secret"));
    expect(res.status).toBe(401);
    expect(getServiceClient).not.toHaveBeenCalled();
    expect(fake.rpcCalls).toEqual([]);
    expect(methods).toEqual([]);
  });

  it("approves from an owner button: claims the update, calls the RPC, answers Telegram, 200", async () => {
    const methods = stubTelegram();
    const res = await POST(telegramRequest(callbackUpdate()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fake.rpcCalls).toEqual([
      { fn: "claim_webhook_event", args: { p_source: "telegram", p_event_id: "1001" } },
      { fn: "approve_stock_transfer", args: { transfer_id: TRANSFER_ID } },
    ]);
    expect(methods).toEqual(["answerCallbackQuery", "editMessageText", "sendMessage"]);
  });

  it("says how much the giving shop has when an approval would take it below zero, and keeps the buttons", async () => {
    const sent: Array<{ method: string; body: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        sent.push({ method: String(input).split("/").pop() ?? "", body: String(init?.body) });
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200, headers: { "content-type": "application/json" } });
      }),
    );
    const details = JSON.stringify({ shop: "Delicias", product: "Kiwi", available_grams: 5_000, requested_grams: 50_000, crate_grams: 5_000 });
    rpcAnswer = (call) =>
      call.fn === "claim_webhook_event" ? { data: true, error: null } : { data: null, error: { message: "TRANSFER_EXCEEDS_STOCK", code: "P0001", details } };

    expect((await POST(telegramRequest(callbackUpdate()))).status).toBe(200);

    expect(sent.map((s) => s.method)).toEqual(["answerCallbackQuery"]);
    expect(JSON.parse(sent[0].body)).toMatchObject({ show_alert: true, text: "Delicias solo tiene 5 kg de Kiwi (1 caja) y se piden 50 kg (10 cajas). No se ha aprobado." });
  });

  it("still answers 200 after authentication when handling throws (no provider retry storm), and logs it", async () => {
    vi.mocked(getServiceClient).mockImplementation(() => {
      throw new Error("db down");
    });
    const res = await POST(telegramRequest(callbackUpdate()));
    expect(res.status).toBe(200);
    expect(JSON.parse(String(vi.mocked(console.error).mock.calls[0][0]))).toMatchObject({ level: "error", event: "webhooks.bot.telegram_failed" });
  });

  it("answers 200 to an update it cannot read and logs a warning", async () => {
    const res = await POST(telegramRequest({ hello: "world" }));
    expect(res.status).toBe(200);
    expect(JSON.parse(String(vi.mocked(console.warn).mock.calls[0][0]))).toMatchObject({ event: "webhooks.bot.telegram_not_processed", kind: "invalid_update" });
  });

  it("403 for a bad Twilio signature", async () => {
    const res = await POST(twilioRequest("bad-signature"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: "INVALID_SIGNATURE", message: "Firma no válida." } });
    expect(fake.rpcCalls).toEqual([]);
  });

  it("a signed Twilio message is answered with TwiML 200, even when handling throws", async () => {
    vi.mocked(getServiceClient).mockImplementation(() => {
      throw new Error("db down");
    });
    const res = await POST(twilioRequest(computeTwilioSignature(TWILIO_URL, twilioParams, TWILIO_TOKEN)));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/xml; charset=utf-8");
    expect(await res.text()).toContain("<Response><Message>");
  });

  it("503 NOT_CONFIGURED when the provider of the header is not configured", async () => {
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", "");
    const res = await POST(telegramRequest(callbackUpdate()));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("NOT_CONFIGURED");
  });
});
