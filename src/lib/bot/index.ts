import "server-only";
import { ConfigError, getBotSettings, getTelegramEnv, getTwilioEnv, type BotLocale, type BotProvider } from "@/lib/env";
import { log } from "@/lib/log";
import { isPublicDemo } from "@/lib/public-demo/state";
import type { MessageStyle } from "./format";
import { createTelegramApi, TelegramApiError } from "./telegram";
import { createTwilioApi, sendTransferRequest, TwilioApiError } from "./whatsapp";

export type { MessageStyle } from "./format";

/**
 * Provider-agnostic owner messaging. Callers describe WHAT to send; this module
 * decides HOW for the configured channel (BOT_PROVIDER):
 *   telegram -> HTML parse mode, inline keyboard
 *   whatsapp -> WhatsApp markup, Content template or typed replies
 */

export type OwnerChannel =
  | { provider: "telegram"; style: "telegram-html"; locale: BotLocale; env: ReturnType<typeof getTelegramEnv> }
  | { provider: "whatsapp"; style: "whatsapp"; locale: BotLocale; env: ReturnType<typeof getTwilioEnv> };

export type DeliveryChannel = BotProvider | "none";

let invalidSettingsLogged = false;

/** BOT_LOCALE, defaulting to Spanish when unset. Invalid bot settings also answer Spanish, logged once per server. */
export function getBotLocale(): BotLocale {
  try {
    return getBotSettings().locale;
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    if (!invalidSettingsLogged) {
      invalidSettingsLogged = true;
      log.warn("bot.settings_invalid", { fallback_locale: "es" }, err);
    }
    return "es";
  }
}

/** The configured owner channel, or null when its environment is incomplete (or in the public demo). */
export async function resolveOwnerChannel(): Promise<OwnerChannel | null> {
  // Public demo: no visitor may make the app send a Telegram or WhatsApp message.
  if (await isPublicDemo()) return null;
  try {
    const { provider, locale } = getBotSettings();
    if (provider === "telegram") return { provider, style: "telegram-html", locale, env: getTelegramEnv() };
    return { provider, style: "whatsapp", locale, env: getTwilioEnv() };
  } catch (err) {
    if (err instanceof ConfigError) {
      log.error("bot.channel_not_configured", {}, err);
      return null;
    }
    throw err;
  }
}

export interface OwnerButton {
  /** Label, e.g. "✅ Aprobar". */
  text: string;
  /** Action payload, e.g. "approve:<uuid>" (<= 64 bytes). */
  data: string;
}

export interface OwnerMessage {
  /** Final text, or a renderer called with the channel's style and locale. */
  text: string | ((style: MessageStyle, locale: BotLocale) => string);
  /** Telegram: one inline-keyboard row. WhatsApp: see `transfer` / typed replies. */
  buttons?: readonly OwnerButton[];
  /**
   * Marks a transfer request: on WhatsApp it uses TWILIO_TRANSFER_CONTENT_SID (quick replies)
   * or appends "Responde APROBAR <code> o RECHAZAR <code>".
   */
  transfer?: { id: string; summary: string };
}

export interface OwnerSendResult {
  delivered: boolean;
  channel: DeliveryChannel;
  /** Telegram "<chat_id>:<message_id>" of the actionable (last) chunk; Twilio message SID. */
  messageRef: string | null;
  /** Machine code: NOT_CONFIGURED | TELEGRAM_* | TWILIO_* | SEND_FAILED */
  error?: string;
}

export interface SendOptions {
  /** Defaults to resolveOwnerChannel(); pass null to simulate "not configured". */
  channel?: OwnerChannel | null;
  fetchImpl?: typeof fetch;
}

/** Renders the message text for a style (used by dry runs and by sendOwnerMessage). */
export function renderOwnerText(message: OwnerMessage, style: MessageStyle, locale: BotLocale): string {
  return typeof message.text === "function" ? message.text(style, locale) : message.text;
}

/** Sends a message to the owner. Never throws: failures are reported in the result. */
export async function sendOwnerMessage(message: OwnerMessage, options: SendOptions = {}): Promise<OwnerSendResult> {
  let channel: OwnerChannel | null;
  try {
    channel = options.channel !== undefined ? options.channel : await resolveOwnerChannel();
  } catch (err) {
    log.error("bot.channel_unavailable", {}, err);
    return { delivered: false, channel: "none", messageRef: null, error: "NOT_CONFIGURED" };
  }
  if (!channel) return { delivered: false, channel: "none", messageRef: null, error: "NOT_CONFIGURED" };

  const text = renderOwnerText(message, channel.style, channel.locale);
  try {
    if (channel.provider === "telegram") {
      const api = createTelegramApi({ botToken: channel.env.botToken, fetchImpl: options.fetchImpl });
      const sent = await api.sendMessage({
        chatId: channel.env.ownerChatId,
        text,
        replyMarkup: message.buttons?.length
          ? { inline_keyboard: [message.buttons.map((b) => ({ text: b.text, callback_data: b.data }))] }
          : undefined,
      });
      const last = sent.at(-1);
      return { delivered: sent.length > 0, channel: "telegram", messageRef: last ? `${last.chat.id}:${last.message_id}` : null };
    }

    const api = createTwilioApi({
      accountSid: channel.env.accountSid,
      authToken: channel.env.authToken,
      from: channel.env.whatsappFrom,
      fetchImpl: options.fetchImpl,
    });
    if (message.transfer) {
      const sid = await sendTransferRequest(api, {
        to: channel.env.ownerWhatsappTo,
        transferId: message.transfer.id,
        summary: message.transfer.summary,
        body: text,
        locale: channel.locale,
        contentSid: channel.env.transferContentSid,
      });
      return { delivered: true, channel: "whatsapp", messageRef: sid };
    }
    // Generic buttons on WhatsApp become typed replies the webhook understands ("approve:<uuid>").
    const hints = message.buttons?.length ? `\n\n${message.buttons.map((b) => `${b.text}: ${b.data}`).join("\n")}` : "";
    const sids = await api.sendText({ to: channel.env.ownerWhatsappTo, body: text + hints });
    return { delivered: sids.length > 0, channel: "whatsapp", messageRef: sids.at(-1) ?? null };
  } catch (err) {
    const code = err instanceof TelegramApiError || err instanceof TwilioApiError ? err.code : "SEND_FAILED";
    log.error("bot.delivery_failed", { provider: channel.provider, code }, err);
    return { delivered: false, channel: channel.provider, messageRef: null, error: code };
  }
}
