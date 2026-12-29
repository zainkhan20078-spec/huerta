import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerChannel } from "@/lib/bot";
import { notificationSummary, notifyTransferRequestWith, type NotifyResult } from "@/lib/notifications/transfer";
import {
  createFakeSupabase,
  createFetchMock,
  formBody,
  hasOp,
  jsonBody,
  jsonResponse,
  methodOf,
  opArgs,
  PRODUCT_ID,
  telegramOk,
  TRANSFER_ID,
  type DbResult,
  type QueryLog,
} from "./support/fakes";

const NOW = new Date("2026-12-16T10:15:00.000Z");

const telegramChannel: OwnerChannel = {
  provider: "telegram",
  style: "telegram-html",
  locale: "es",
  env: { botToken: "1:T", ownerChatId: "42", webhookSecret: "s".repeat(24) },
};

function whatsappChannel(contentSid: string | null): OwnerChannel {
  return {
    provider: "whatsapp",
    style: "whatsapp",
    locale: "es",
    env: {
      accountSid: "AC" + "0".repeat(32),
      authToken: "tok",
      whatsappFrom: "whatsapp:+14155238886",
      ownerWhatsappTo: "whatsapp:+34600000000",
      transferContentSid: contentSid,
      publicBaseUrl: "https://frut.example.com",
    },
  };
}

function db(opts: { status?: string; transfer?: "missing" | "error"; stockGrams?: number | null; updateError?: boolean; shopsError?: boolean; stockError?: boolean } = {}) {
  return createFakeSupabase({
    from: {
      stock_transfers: (q: QueryLog): DbResult => {
        if (hasOp(q, "update")) return { data: null, error: opts.updateError ? { message: "update failed" } : null };
        if (opts.transfer === "missing") return { data: null, error: null };
        if (opts.transfer === "error") return { data: null, error: { message: "boom" } };
        return {
          data: {
            id: TRANSFER_ID,
            from_shop_id: 3,
            to_shop_id: 1,
            product_id: PRODUCT_ID,
            crates_requested: 2,
            grams_amount: 20000,
            status: opts.status ?? "pending",
            requested_by: null,
          },
          error: null,
        };
      },
      products: () => ({ data: { name: "Tomate Daniela", default_crate_weight_grams: 10000 }, error: null }),
      shops: () =>
        opts.shopsError
          ? { data: null, error: { message: "shops down" } }
          : {
              data: [
                { id: 1, name: "Shop 1" },
                { id: 3, name: "Shop 3" },
              ],
              error: null,
            },
    },
    rpc: {
      product_stock: () =>
        opts.stockError
          ? { data: null, error: { message: "rpc down" } }
          : { data: { basis: "current", grams: opts.stockGrams === null ? 0 : (opts.stockGrams ?? 50000) }, error: null },
    },
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("notifyTransferRequest", () => {
  it("returns NOT_CONFIGURED without touching the database", async () => {
    const fake = db();
    const res = await notifyTransferRequestWith(TRANSFER_ID, { getClient: () => fake.client, resolveChannel: () => null });
    expect(res).toEqual({ delivered: false, reason: "not_configured" });
    expect(fake.queries).toHaveLength(0);
  });

  it("validates the id and reports missing / resolved transfers", async () => {
    const deps = (fake: ReturnType<typeof db>) => ({ getClient: () => fake.client, resolveChannel: () => telegramChannel });
    expect(await notifyTransferRequestWith("nope", deps(db()))).toEqual({ delivered: false, reason: "not_found" });
    expect(await notifyTransferRequestWith(TRANSFER_ID, deps(db({ transfer: "missing" })))).toEqual({ delivered: false, reason: "not_found" });
    expect(await notifyTransferRequestWith(TRANSFER_ID, deps(db({ transfer: "error" })))).toEqual({ delivered: false, reason: "load_failed" });
    expect(await notifyTransferRequestWith(TRANSFER_ID, deps(db({ status: "approved" })))).toEqual({ delivered: false, reason: "not_pending" });
  });

  it("sends the Telegram request with inline buttons and records the message ref", async () => {
    const fake = db();
    const telegram = telegramOk();
    const res = await notifyTransferRequestWith(TRANSFER_ID, {
      getClient: () => fake.client,
      resolveChannel: () => telegramChannel,
      fetchImpl: telegram.fetchImpl,
      now: () => NOW,
    });

    expect(res).toEqual({ delivered: true, channel: "telegram" });
    const body = jsonBody(telegram.calls[0]);
    expect(methodOf(telegram.calls[0])).toBe("sendMessage");
    expect(body.chat_id).toBe("42");
    expect(String(body.text)).toContain("<b>Shop 1 pide 2 cajas de Tomate Daniela a Shop 3</b>");
    expect(String(body.text)).toContain("Stock en Shop 3: 5,0 cajas (50,000 kg)");
    expect(body.reply_markup).toEqual({
      inline_keyboard: [
        [
          { text: "✅ Aprobar", callback_data: `approve:${TRANSFER_ID}` },
          { text: "❌ Rechazar", callback_data: `reject:${TRANSFER_ID}` },
        ],
      ],
    });

    const update = fake.queries.find((q) => q.table === "stock_transfers" && hasOp(q, "update"));
    if (!update) throw new Error("the notification was not recorded");
    expect(opArgs(update, "update")).toEqual([
      { notified_at: NOW.toISOString(), notification_channel: "telegram", notification_message_ref: "42:500" },
    ]);
    expect(opArgs(update, "eq")).toEqual(["id", TRANSFER_ID]);
  });

  it("still reports delivery when only the bookkeeping update fails", async () => {
    const telegram = telegramOk();
    const fake = db({ updateError: true });
    const res = await notifyTransferRequestWith(TRANSFER_ID, { getClient: () => fake.client, resolveChannel: () => telegramChannel, fetchImpl: telegram.fetchImpl });
    expect(res).toEqual({ delivered: true, channel: "telegram" });
  });

  it("reports provider failures with the provider and its code (route answers 502)", async () => {
    const failing = createFetchMock(() => jsonResponse({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }, 403));
    const fake = db();
    const res = await notifyTransferRequestWith(TRANSFER_ID, { getClient: () => fake.client, resolveChannel: () => telegramChannel, fetchImpl: failing.fetchImpl });
    expect(res).toEqual({ delivered: false, reason: "provider", provider: "telegram", code: "TELEGRAM_API" });
    expect(fake.queries.some((q) => hasOp(q, "update"))).toBe(false);
  });

  it("still sends with the spec labels and an unknown stock when only the context reads fail", async () => {
    const fake = db({ shopsError: true, stockError: true });
    const telegram = telegramOk();
    const res = await notifyTransferRequestWith(TRANSFER_ID, { getClient: () => fake.client, resolveChannel: () => telegramChannel, fetchImpl: telegram.fetchImpl });
    expect(res).toEqual({ delivered: true, channel: "telegram" });
    expect(String(jsonBody(telegram.calls[0]).text)).toContain("<b>Shop 1 pide 2 cajas de Tomate Daniela a Shop 3</b>");
    const warnings = vi.mocked(console.warn).mock.calls.map((call) => JSON.parse(String(call[0])).event);
    expect(warnings.sort()).toEqual(["notifications.transfer.stock_unavailable", "shops.names_unavailable"]);
  });

  it("falls back to WhatsApp text with typed-reply instructions and stores the SID", async () => {
    const twilio = createFetchMock(() => jsonResponse({ sid: "SM" + "a".repeat(32), status: "queued" }, 201));
    const fake = db({ stockGrams: null });
    const res = await notifyTransferRequestWith(TRANSFER_ID, { getClient: () => fake.client, resolveChannel: () => whatsappChannel(null), fetchImpl: twilio.fetchImpl, now: () => NOW });

    expect(res).toEqual({ delivered: true, channel: "whatsapp" });
    const body = formBody(twilio.calls[0]).get("Body") ?? "";
    expect(body.startsWith("*Shop 1 pide 2 cajas de Tomate Daniela a Shop 3*")).toBe(true);
    expect(body).toContain("Stock en Shop 3: 0,0 cajas (0,000 kg)");
    expect(body.endsWith("Responde APROBAR 3f2c1a4b o RECHAZAR 3f2c1a4b")).toBe(true);
    const update = fake.queries.find((q) => hasOp(q, "update")) as QueryLog;
    expect(opArgs(update, "update")).toEqual([{ notified_at: NOW.toISOString(), notification_channel: "whatsapp", notification_message_ref: "SM" + "a".repeat(32) }]);
  });

  it("uses the WhatsApp Content template when configured", async () => {
    const twilio = createFetchMock(() => jsonResponse({ sid: "SM" + "b".repeat(32), status: "queued" }, 201));
    const contentSid = "HX" + "c".repeat(32);
    const fake = db();
    await notifyTransferRequestWith(TRANSFER_ID, { getClient: () => fake.client, resolveChannel: () => whatsappChannel(contentSid), fetchImpl: twilio.fetchImpl });
    const form = formBody(twilio.calls[0]);
    expect(form.get("ContentSid")).toBe(contentSid);
    const vars = JSON.parse(form.get("ContentVariables") ?? "{}") as Record<string, string>;
    expect(vars["2"]).toBe(TRANSFER_ID);
    expect(vars["1"]).toMatch(/^Shop 1 pide 2 cajas de Tomate Daniela a Shop 3 \(/);
  });

  it("never throws, even when the client factory does", async () => {
    const res = await notifyTransferRequestWith(TRANSFER_ID, {
      getClient: () => {
        throw new Error("kaboom");
      },
      resolveChannel: () => telegramChannel,
    });
    expect(res).toEqual({ delivered: false, reason: "internal" });
  });
});

describe("notificationSummary (the wire form both routes answer)", () => {
  it.each<[NotifyResult, ReturnType<typeof notificationSummary>]>([
    [{ delivered: true, channel: "whatsapp" }, { delivered: true, channel: "whatsapp" }],
    [{ delivered: false, reason: "provider", provider: "telegram", code: "TELEGRAM_TIMEOUT" }, { delivered: false, channel: "telegram", error: "TELEGRAM_TIMEOUT" }],
    [{ delivered: false, reason: "not_configured" }, { delivered: false, channel: "none", error: "NOT_CONFIGURED" }],
    [{ delivered: false, reason: "not_found" }, { delivered: false, channel: "none", error: "TRANSFER_NOT_FOUND" }],
    [{ delivered: false, reason: "not_pending" }, { delivered: false, channel: "none", error: "TRANSFER_NOT_PENDING" }],
    [{ delivered: false, reason: "load_failed" }, { delivered: false, channel: "none", error: "LOAD_FAILED" }],
    [{ delivered: false, reason: "internal" }, { delivered: false, channel: "none", error: "INTERNAL_ERROR" }],
  ])("%j -> %j", (result, summary) => {
    expect(notificationSummary(result)).toEqual(summary);
  });
});
