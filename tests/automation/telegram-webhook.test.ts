import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTelegramApi } from "@/lib/bot/telegram";
import { handleTelegramUpdate, type TelegramWebhookDeps } from "@/lib/bot/telegram-webhook";
import { normalizeShops } from "@/lib/shops";
import { createFakeStore, createFetchMock, jsonBody, jsonResponse, methodOf, telegramOk, TRANSFER_ID, transferResult, type FakeStore } from "./support/fakes";

const OWNER = "42";
const ORIGINAL = "Shop 1 pide 2 cajas de Tomate Daniela a Shop 3\n≈ 20,000 kg · Stock en Shop 3: 5,0 cajas (50,000 kg)\nRef. 3f2c1a4b";

function callbackUpdate(opts: { updateId?: number; fromId?: number; chatId?: number; data?: string; text?: string | null } = {}) {
  return {
    update_id: opts.updateId ?? 1001,
    callback_query: {
      id: "cbq-1",
      from: { id: opts.fromId ?? 42, is_bot: false, first_name: "Jefe" },
      message: {
        message_id: 77,
        date: 1765900000,
        chat: { id: opts.chatId ?? 42, type: "private" },
        ...(opts.text === null ? {} : { text: opts.text ?? ORIGINAL }),
      },
      data: opts.data ?? `approve:${TRANSFER_ID}`,
    },
  };
}

function setup(storeOpts: Parameters<typeof createFakeStore>[0] = {}, locale: "es" | "en" = "es") {
  const telegram = telegramOk();
  const store: FakeStore = createFakeStore(storeOpts);
  const deps: TelegramWebhookDeps = { ownerChatId: OWNER, locale, api: createTelegramApi({ botToken: "1:T", fetchImpl: telegram.fetchImpl }), store };
  return { deps, store, calls: telegram.calls };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

/** Events of the JSON log lines written at `level`. */
function loggedEvents(level: "error" | "warn"): unknown[] {
  return vi.mocked(console[level]).mock.calls.map((call) => JSON.parse(String(call[0])));
}

describe("Telegram update parsing", () => {
  it("ignores payloads that are not Telegram updates", async () => {
    const { deps, calls, store } = setup();
    expect(await handleTelegramUpdate({ hello: "world" }, deps)).toEqual({ kind: "invalid_update" });
    expect(await handleTelegramUpdate(undefined, deps)).toEqual({ kind: "invalid_update" });
    expect(calls).toHaveLength(0);
    expect(store.claimed).toHaveLength(0);
  });

  it("ignores update kinds we do not handle", async () => {
    const { deps } = setup();
    expect(await handleTelegramUpdate({ update_id: 5, edited_message: { message_id: 1, chat: { id: 42 } } }, deps)).toEqual({
      kind: "ignored",
      reason: "unsupported_update",
    });
  });
});

describe("switched off in Funciones", () => {
  it.each([["alerts"], ["transfers"]] as const)("an old button says so and moves nothing (%s)", async (what) => {
    const { deps, calls, store } = setup();
    const outcome = await handleTelegramUpdate(callbackUpdate(), { ...deps, switchedOff: async () => what });
    expect(outcome).toEqual({ kind: "switched_off" });
    expect(calls.map(methodOf)).toEqual(["answerCallbackQuery"]);
    expect(jsonBody(calls[0])).toMatchObject({ show_alert: true, text: expect.stringContaining("apagados") });
    expect(store.claimed).toHaveLength(0);
    expect(store.approveCalls).toHaveLength(0);
  });

  it("a message gets no reply", async () => {
    const { deps, calls } = setup();
    const message = { update_id: 7, message: { message_id: 1, date: 1765900000, from: { id: 42, is_bot: false, first_name: "Jefe" }, chat: { id: 42, type: "private" }, text: "hola" } };
    expect(await handleTelegramUpdate(message, { ...deps, switchedOff: async () => "alerts" })).toEqual({ kind: "switched_off" });
    expect(calls).toHaveLength(0);
  });
});

describe("authorization", () => {
  it("answers 'No autorizado' to anyone but the owner and touches nothing", async () => {
    const { deps, calls, store } = setup();
    const outcome = await handleTelegramUpdate(callbackUpdate({ fromId: 666, chatId: 666 }), deps);
    expect(outcome).toEqual({ kind: "unauthorized" });
    expect(calls.map(methodOf)).toEqual(["answerCallbackQuery"]);
    expect(jsonBody(calls[0])).toMatchObject({ callback_query_id: "cbq-1", text: "No autorizado" });
    expect(store.claimed).toHaveLength(0);
    expect(store.approveCalls).toHaveLength(0);
  });

  it("accepts the owner's chat id even when from.id differs (configured group chat)", async () => {
    const { deps, store } = setup();
    const outcome = await handleTelegramUpdate(callbackUpdate({ fromId: 7, chatId: 42 }), deps);
    expect(outcome).toMatchObject({ kind: "resolved" });
    expect(store.approveCalls).toEqual([TRANSFER_ID]);
  });
});

describe("approve flow", () => {
  it("claims the update, approves, toasts, edits the request and posts the spec reply (es)", async () => {
    const { deps, calls, store } = setup();
    const outcome = await handleTelegramUpdate(callbackUpdate(), deps);

    expect(outcome).toEqual({ kind: "resolved", action: "approve", transferId: TRANSFER_ID, alreadyResolved: false });
    expect(store.claimed).toEqual([{ source: "telegram", eventId: "1001" }]);
    expect(store.approveCalls).toEqual([TRANSFER_ID]);
    expect(calls.map(methodOf)).toEqual(["answerCallbackQuery", "editMessageText", "sendMessage"]);

    expect(jsonBody(calls[0])).toMatchObject({ text: "Traspaso aprobado" });
    const edit = jsonBody(calls[1]);
    expect(edit).toMatchObject({ chat_id: 42, message_id: 77, reply_markup: { inline_keyboard: [] } });
    expect(edit.text).toBe(`${ORIGINAL}\n\n<b>✅ Aprobado</b>`);
    expect(jsonBody(calls[2])).toMatchObject({ chat_id: 42, text: "Traspaso aprobado. Inventarios de Shop 1 y Shop 3 actualizados." });
  });

  it("names the shops as configured in the shops table", async () => {
    const shops = normalizeShops([
      { id: 1, name: "Delicias" },
      { id: 2, name: "Actur" },
      { id: 3, name: "Centro" },
    ]);
    const { deps, calls } = setup({ shops });
    await handleTelegramUpdate(callbackUpdate(), deps);
    expect(jsonBody(calls[2]).text).toBe("Traspaso aprobado. Inventarios de Delicias y Centro actualizados.");
  });

  it("replies with the exact English spec sentence when BOT_LOCALE=en", async () => {
    const { deps, calls } = setup({}, "en");
    await handleTelegramUpdate(callbackUpdate(), deps);
    expect(jsonBody(calls[2]).text).toBe("Transfer approved. Shop 1 and Shop 3 inventories updated.");
  });

  it("re-renders the request when Telegram did not include the original text", async () => {
    const { deps, calls } = setup();
    await handleTelegramUpdate(callbackUpdate({ text: null }), deps);
    expect(jsonBody(calls[1]).text).toBe("<b>Shop 1 pide 2 cajas de Tomate Daniela a Shop 3</b>\n\n<b>✅ Aprobado</b>");
  });

  it("rejects with reject_stock_transfer and a rejection reply", async () => {
    const { deps, calls, store } = setup();
    const outcome = await handleTelegramUpdate(callbackUpdate({ data: `reject:${TRANSFER_ID}` }), deps);
    expect(outcome).toMatchObject({ kind: "resolved", action: "reject" });
    expect(store.rejectCalls).toEqual([{ id: TRANSFER_ID, reason: "Rechazado desde Telegram" }]);
    expect(jsonBody(calls[1]).text).toContain("<b>❌ Rechazado</b>");
    expect(jsonBody(calls[2]).text).toBe("Traspaso rechazado. No se ha movido stock entre Shop 1 y Shop 3.");
  });
});

describe("de-duplication and idempotency", () => {
  it("drops a retried update without calling the RPC or Telegram", async () => {
    const { deps, calls, store } = setup({ claim: false });
    expect(await handleTelegramUpdate(callbackUpdate(), deps)).toEqual({ kind: "duplicate" });
    expect(store.approveCalls).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("says 'already approved' without posting the approval reply twice", async () => {
    const { deps, calls } = setup({ approve: { ok: true, data: transferResult({ already_resolved: true }) } });
    const outcome = await handleTelegramUpdate(callbackUpdate({ updateId: 1002 }), deps);
    expect(outcome).toMatchObject({ kind: "resolved", alreadyResolved: true });
    expect(calls.map(methodOf)).toEqual(["answerCallbackQuery", "editMessageText"]);
    expect(jsonBody(calls[0])).toMatchObject({ show_alert: true, text: "Este traspaso ya estaba aprobado; no se ha vuelto a mover stock." });
    expect(jsonBody(calls[1]).text).toContain("✅ Ya estaba aprobado");
  });

  it("explains conflicts (approve on a rejected transfer) and removes the keyboard", async () => {
    const { deps, calls } = setup({ approve: { ok: false, code: "TRANSFER_ALREADY_REJECTED" } });
    const outcome = await handleTelegramUpdate(callbackUpdate(), deps);
    expect(outcome).toEqual({ kind: "failed", action: "approve", transferId: TRANSFER_ID, code: "TRANSFER_ALREADY_REJECTED" });
    expect(calls.map(methodOf)).toEqual(["answerCallbackQuery", "editMessageText"]);
    expect(jsonBody(calls[0]).text).toBe("No se puede aprobar: el traspaso ya fue rechazado.");
    expect(jsonBody(calls[1]).text).toContain("❌ Ya estaba rechazado");
  });

  it("handles a deleted transfer", async () => {
    const { deps, calls } = setup({ approve: { ok: false, code: "TRANSFER_NOT_FOUND" } });
    await handleTelegramUpdate(callbackUpdate(), deps);
    expect(jsonBody(calls[0]).text).toBe("Traspaso no encontrado");
    expect(jsonBody(calls[1]).text).toContain("Traspaso no encontrado");
  });

  it("keeps the keyboard on RPC errors so the owner can retry", async () => {
    const { deps, calls } = setup({ approve: { ok: false, code: "RPC_ERROR" } });
    await handleTelegramUpdate(callbackUpdate(), deps);
    expect(calls.map(methodOf)).toEqual(["answerCallbackQuery"]);
    expect(jsonBody(calls[0])).toMatchObject({ show_alert: true });
  });

  it("reports a failed claim to the owner without acting", async () => {
    const { deps, calls, store } = setup({ claim: "throw" });
    expect(await handleTelegramUpdate(callbackUpdate(), deps)).toEqual({ kind: "error", stage: "claim" });
    expect(store.approveCalls).toHaveLength(0);
    expect(jsonBody(calls[0]).text).toBe("Error. Inténtalo de nuevo");
    expect(loggedEvents("error")).toEqual([expect.objectContaining({ level: "error", event: "bot.telegram.claim_failed", err: expect.objectContaining({ message: "db down" }) })]);
  });

  it("answers unknown callback data", async () => {
    const { deps, store } = setup();
    expect(await handleTelegramUpdate(callbackUpdate({ data: "delete:everything" }), deps)).toEqual({ kind: "unknown_action" });
    expect(store.approveCalls).toHaveLength(0);
  });

  it("still posts the reply when editing the old message fails", async () => {
    const telegram = createFetchMock((call) => {
      const method = methodOf(call);
      if (method === "editMessageText") return jsonResponse({ ok: false, error_code: 400, description: "Bad Request: message can't be edited" }, 400);
      if (method === "answerCallbackQuery") return jsonResponse({ ok: true, result: true });
      return jsonResponse({ ok: true, result: { message_id: 9, chat: { id: 42 } } });
    });
    const store = createFakeStore({});
    const outcome = await handleTelegramUpdate(callbackUpdate(), {
      ownerChatId: OWNER,
      locale: "es",
      api: createTelegramApi({ botToken: "1:T", fetchImpl: telegram.fetchImpl }),
      store,
    });
    expect(outcome).toMatchObject({ kind: "resolved" });
    expect(telegram.calls.map(methodOf)).toEqual(["answerCallbackQuery", "editMessageText", "sendMessage"]);
    expect(loggedEvents("warn")).toEqual([expect.objectContaining({ level: "warn", event: "bot.telegram.call_failed", call: "editMessageText" })]);
  });
});

describe("plain messages", () => {
  it("answers the owner politely with help", async () => {
    const { deps, calls, store } = setup();
    const outcome = await handleTelegramUpdate({ update_id: 2001, message: { message_id: 3, chat: { id: 42 }, from: { id: 42 }, text: "hola" } }, deps);
    expect(outcome).toEqual({ kind: "help_sent" });
    expect(store.claimed).toEqual([{ source: "telegram", eventId: "2001" }]);
    expect(jsonBody(calls[0]).text).toContain("Los avisos de traspaso llegan aquí");
  });

  it("ignores strangers silently", async () => {
    const { deps, calls, store } = setup();
    const outcome = await handleTelegramUpdate({ update_id: 2002, message: { message_id: 3, chat: { id: 9 }, from: { id: 9 }, text: "/start" } }, deps);
    expect(outcome).toEqual({ kind: "ignored", reason: "not_owner" });
    expect(calls).toHaveLength(0);
    expect(store.claimed).toHaveLength(0);
  });
});
