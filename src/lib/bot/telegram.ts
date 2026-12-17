import "server-only";
import { z } from "zod";
import { balanceHtmlChunks, chunkText } from "./format";

export { escapeHtml } from "./format";

/**
 * Minimal Telegram Bot API client over fetch (no SDK). Every call has a timeout,
 * every response is Zod-parsed, and failures surface as TelegramApiError.
 * The bot token is part of the request URL: never log URLs or raw errors from fetch.
 */

/** Telegram's hard limit is 4096 chars after entity parsing; keep headroom for re-balanced tags. */
export const TELEGRAM_MAX_MESSAGE_CHARS = 4000;
const CHUNK_HEADROOM = 96;
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_API_BASE = "https://api.telegram.org";

export type TelegramErrorCode = "TELEGRAM_TIMEOUT" | "TELEGRAM_NETWORK" | "TELEGRAM_API" | "TELEGRAM_BAD_RESPONSE";

export class TelegramApiError extends Error {
  constructor(
    readonly code: TelegramErrorCode,
    message: string,
    readonly httpStatus: number | null = null,
    readonly description: string | null = null,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "TelegramApiError";
  }
}

/** True for the harmless 400 Telegram returns when an edit would not change anything. */
export function isMessageNotModified(err: unknown): boolean {
  return err instanceof TelegramApiError && /message is not modified/i.test(err.description ?? "");
}

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

export interface InlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export const TelegramUserSchema = z.object({
  id: z.number().int(),
  is_bot: z.boolean().optional(),
  first_name: z.string().optional(),
  username: z.string().optional(),
});

export const TelegramChatSchema = z.object({
  id: z.number().int(),
  type: z.string().optional(),
});

export const TelegramMessageSchema = z.object({
  message_id: z.number().int(),
  chat: TelegramChatSchema,
  from: TelegramUserSchema.optional(),
  date: z.number().optional(),
  text: z.string().optional(),
});
export type TelegramMessage = z.infer<typeof TelegramMessageSchema>;

export const TelegramCallbackQuerySchema = z.object({
  id: z.string().min(1),
  from: TelegramUserSchema,
  /** Absent when the message is too old; "inaccessible" messages have no text. */
  message: TelegramMessageSchema.optional(),
  data: z.string().optional(),
});
export type TelegramCallbackQuery = z.infer<typeof TelegramCallbackQuerySchema>;

/** Only the update kinds we subscribe to (allowed_updates: message, callback_query). */
export const TelegramUpdateSchema = z.object({
  update_id: z.number().int(),
  message: TelegramMessageSchema.optional(),
  edited_message: TelegramMessageSchema.optional(),
  callback_query: TelegramCallbackQuerySchema.optional(),
});
export type TelegramUpdate = z.infer<typeof TelegramUpdateSchema>;

const EnvelopeSchema = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  description: z.string().optional(),
  error_code: z.number().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
});

const SentMessageSchema = z.object({
  message_id: z.number().int(),
  chat: z.object({ id: z.number().int() }),
});
export type SentMessage = z.infer<typeof SentMessageSchema>;

/** editMessageText/ReplyMarkup return the Message, or `true` for inline messages. */
const EditResultSchema = z.union([z.literal(true), SentMessageSchema]);

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface TelegramClientOptions {
  botToken: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  apiBaseUrl?: string;
}

export interface SendMessageParams {
  chatId: string | number;
  /** HTML (parse_mode HTML). Escape untrusted parts with escapeHtml. */
  text: string;
  /** Attached to the LAST chunk when the text is split. */
  replyMarkup?: InlineKeyboardMarkup;
  disableNotification?: boolean;
}

export interface TelegramApi {
  /** Sends (chunked if > 4000 chars) and returns one entry per chunk, in order. */
  sendMessage(params: SendMessageParams): Promise<SentMessage[]>;
  /** Omitting replyMarkup removes the inline keyboard. */
  editMessageText(params: { chatId: string | number; messageId: number; text: string; replyMarkup?: InlineKeyboardMarkup }): Promise<void>;
  editMessageReplyMarkup(params: { chatId: string | number; messageId: number; replyMarkup: InlineKeyboardMarkup | null }): Promise<void>;
  answerCallbackQuery(params: { callbackQueryId: string; text?: string; showAlert?: boolean }): Promise<void>;
}

const EMPTY_KEYBOARD: InlineKeyboardMarkup = { inline_keyboard: [] };

/** Splits an HTML message into Telegram-sized chunks with balanced tags. */
export function chunkTelegramHtml(text: string): string[] {
  return balanceHtmlChunks(chunkText(text, TELEGRAM_MAX_MESSAGE_CHARS - CHUNK_HEADROOM));
}

export function createTelegramApi(options: TelegramClientOptions): TelegramApi {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const base = (options.apiBaseUrl ?? DEFAULT_API_BASE).replace(/\/+$/, "");

  async function call<T>(method: string, payload: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/bot${options.botToken}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      // Deliberately not embedding err.message: undici messages can contain the URL (and the token).
      throw new TelegramApiError(isTimeout ? "TELEGRAM_TIMEOUT" : "TELEGRAM_NETWORK", `Telegram ${method}: ${isTimeout ? "timeout" : "network error"}`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new TelegramApiError("TELEGRAM_BAD_RESPONSE", `Telegram ${method}: non-JSON response`, response.status);
    }
    const envelope = EnvelopeSchema.safeParse(body);
    if (!envelope.success) {
      throw new TelegramApiError("TELEGRAM_BAD_RESPONSE", `Telegram ${method}: unexpected response shape`, response.status);
    }
    if (!envelope.data.ok) {
      const description = envelope.data.description ?? "unknown error";
      throw new TelegramApiError(
        "TELEGRAM_API",
        `Telegram ${method} failed (${envelope.data.error_code ?? response.status}): ${description}`,
        envelope.data.error_code ?? response.status,
        description,
        envelope.data.parameters?.retry_after ?? null,
      );
    }
    const result = schema.safeParse(envelope.data.result);
    if (!result.success) {
      throw new TelegramApiError("TELEGRAM_BAD_RESPONSE", `Telegram ${method}: unexpected result shape`, response.status);
    }
    return result.data;
  }

  return {
    async sendMessage({ chatId, text, replyMarkup, disableNotification }) {
      const chunks = chunkTelegramHtml(text);
      const sent: SentMessage[] = [];
      for (let i = 0; i < chunks.length; i++) {
        const isLast = i === chunks.length - 1;
        sent.push(
          await call(
            "sendMessage",
            {
              chat_id: chatId,
              text: chunks[i],
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
              ...(disableNotification ? { disable_notification: true } : {}),
              ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
            },
            SentMessageSchema,
          ),
        );
      }
      return sent;
    },

    async editMessageText({ chatId, messageId, text, replyMarkup }) {
      // Edited text cannot be split: keep the first chunk (requests are far below the limit).
      const [first] = chunkTelegramHtml(text);
      await call(
        "editMessageText",
        {
          chat_id: chatId,
          message_id: messageId,
          text: first ?? "",
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          reply_markup: replyMarkup ?? EMPTY_KEYBOARD,
        },
        EditResultSchema,
      );
    },

    async editMessageReplyMarkup({ chatId, messageId, replyMarkup }) {
      await call(
        "editMessageReplyMarkup",
        { chat_id: chatId, message_id: messageId, reply_markup: replyMarkup ?? EMPTY_KEYBOARD },
        EditResultSchema,
      );
    },

    async answerCallbackQuery({ callbackQueryId, text, showAlert }) {
      await call(
        "answerCallbackQuery",
        {
          callback_query_id: callbackQueryId,
          ...(text ? { text: text.slice(0, 200) } : {}),
          ...(showAlert ? { show_alert: true } : {}),
        },
        z.literal(true),
      );
    },
  };
}
