import { describe, expect, it } from "vitest";
import { chunkTelegramHtml, createTelegramApi, isMessageNotModified, TelegramApiError, TELEGRAM_MAX_MESSAGE_CHARS } from "@/lib/bot/telegram";
import { createFetchMock, jsonBody, jsonResponse, methodOf, telegramOk } from "./support/fakes";

const TOKEN = "123456:SECRET-TOKEN";

describe("Telegram client", () => {
  it("sends HTML messages to the bot endpoint with the keyboard", async () => {
    const { fetchImpl, calls } = telegramOk();
    const api = createTelegramApi({ botToken: TOKEN, fetchImpl });
    const sent = await api.sendMessage({
      chatId: "42",
      text: "<b>Hola</b>",
      replyMarkup: { inline_keyboard: [[{ text: "✅ Aprobar", callback_data: "approve:x" }]] },
    });
    expect(sent).toEqual([{ message_id: 500, chat: { id: 42 } }]);
    expect(calls[0].url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(calls[0].method).toBe("POST");
    const body = jsonBody(calls[0]);
    expect(body.parse_mode).toBe("HTML");
    expect(body.chat_id).toBe("42");
    expect(body.reply_markup).toEqual({ inline_keyboard: [[{ text: "✅ Aprobar", callback_data: "approve:x" }]] });
  });

  it("chunks long messages and attaches the keyboard to the last chunk only", async () => {
    const { fetchImpl, calls } = telegramOk();
    const api = createTelegramApi({ botToken: TOKEN, fetchImpl });
    const rows = Array.from({ length: 300 }, (_, i) => `Shop ${i % 3 + 1}   ${String(i).padStart(4, "0")},000 kg   12,00 €`);
    const text = `<b>Cierre</b>\n<pre>${rows.join("\n")}</pre>`;
    const sent = await api.sendMessage({ chatId: 42, text, replyMarkup: { inline_keyboard: [[{ text: "ok", callback_data: "d" }]] } });

    expect(sent.length).toBeGreaterThan(1);
    expect(calls).toHaveLength(sent.length);
    calls.forEach((c, i) => {
      const body = jsonBody(c);
      const chunk = String(body.text);
      expect(chunk.length).toBeLessThanOrEqual(4096);
      // Every chunk is valid HTML on its own: <pre> opened and closed.
      expect(chunk.split("<pre>").length).toBe(chunk.split("</pre>").length);
      expect("reply_markup" in body).toBe(i === calls.length - 1);
    });
  });

  it("chunkTelegramHtml keeps short messages intact", () => {
    expect(chunkTelegramHtml("<b>x</b>")).toEqual(["<b>x</b>"]);
    expect(TELEGRAM_MAX_MESSAGE_CHARS).toBe(4000);
  });

  it("removes the keyboard when editing without one", async () => {
    const { fetchImpl, calls } = telegramOk();
    const api = createTelegramApi({ botToken: TOKEN, fetchImpl });
    await api.editMessageText({ chatId: 42, messageId: 7, text: "done" });
    expect(methodOf(calls[0])).toBe("editMessageText");
    expect(jsonBody(calls[0])).toMatchObject({ chat_id: 42, message_id: 7, text: "done", reply_markup: { inline_keyboard: [] } });
  });

  it("answers callback queries (text capped at 200 chars)", async () => {
    const { fetchImpl, calls } = telegramOk();
    const api = createTelegramApi({ botToken: TOKEN, fetchImpl });
    await api.answerCallbackQuery({ callbackQueryId: "cb1", text: "x".repeat(250), showAlert: true });
    expect(jsonBody(calls[0])).toEqual({ callback_query_id: "cb1", text: "x".repeat(200), show_alert: true });
  });

  it("maps Bot API errors to TelegramApiError with status and description", async () => {
    const { fetchImpl } = createFetchMock(() => jsonResponse({ ok: false, error_code: 400, description: "Bad Request: chat not found" }, 400));
    const api = createTelegramApi({ botToken: TOKEN, fetchImpl });
    const err = await api.sendMessage({ chatId: 1, text: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err).toMatchObject({ code: "TELEGRAM_API", httpStatus: 400, description: "Bad Request: chat not found" });
  });

  it("detects the harmless 'message is not modified' edit error", async () => {
    const { fetchImpl } = createFetchMock(() =>
      jsonResponse({ ok: false, error_code: 400, description: "Bad Request: message is not modified: specified new message content is the same" }, 400),
    );
    const api = createTelegramApi({ botToken: TOKEN, fetchImpl });
    const err = await api.editMessageText({ chatId: 1, messageId: 2, text: "x" }).catch((e: unknown) => e);
    expect(isMessageNotModified(err)).toBe(true);
  });

  it("rejects unexpected result shapes", async () => {
    const { fetchImpl } = createFetchMock(() => jsonResponse({ ok: true, result: { nope: 1 } }));
    const api = createTelegramApi({ botToken: TOKEN, fetchImpl });
    await expect(api.sendMessage({ chatId: 1, text: "x" })).rejects.toMatchObject({ code: "TELEGRAM_BAD_RESPONSE" });
  });

  it("reports network failures and timeouts without leaking the token", async () => {
    const network = createFetchMock(() => {
      throw new TypeError(`fetch failed for https://api.telegram.org/bot${TOKEN}/sendMessage`);
    });
    const err = await createTelegramApi({ botToken: TOKEN, fetchImpl: network.fetchImpl })
      .sendMessage({ chatId: 1, text: "x" })
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "TELEGRAM_NETWORK" });
    expect(String((err as Error).message)).not.toContain(TOKEN);

    const timeout = createFetchMock(() => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });
    await expect(createTelegramApi({ botToken: TOKEN, fetchImpl: timeout.fetchImpl }).sendMessage({ chatId: 1, text: "x" })).rejects.toMatchObject({
      code: "TELEGRAM_TIMEOUT",
    });
  });
});
