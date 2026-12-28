import "server-only";
import type { BotLocale } from "@/lib/env";
import { log } from "@/lib/log";
import { shopName } from "@/lib/shops";
import { parseActionData, type TransferAction } from "./commands";
import { escapeHtml } from "./format";
import {
  alreadyResolvedReply,
  approvalReply,
  callbackToast,
  conflictReply,
  noAnswerReply,
  notEnoughStockReply,
  rejectionReply,
  resultLine,
  switchedOffReply,
  telegramHelpText,
  transferRequestHeadline,
  unauthorizedText,
  type BotSwitchOff,
  type ResultLineKind,
  type ToastKind,
  type TransferShops,
} from "./messages";
import { isMessageNotModified, TelegramUpdateSchema, type TelegramApi, type TelegramCallbackQuery, type TelegramMessage } from "./telegram";
import type { TransferActionResult, TransferFailure, TransferFailureCode, TransferRpcResult, TransferStore } from "./transfer-store";

/**
 * Telegram webhook logic, after the secret-token check done by the route:
 * owner check -> de-dup (claim_webhook_event) -> approve/reject RPC -> toast,
 * edit the request (keyboard removed) and post the spec reply.
 * Telegram API failures are logged and swallowed: the route always answers 200.
 */

export interface TelegramWebhookDeps {
  ownerChatId: string;
  locale: BotLocale;
  api: TelegramApi;
  store: TransferStore;
  /** What is switched off in "Funciones", if it stops the bot; absent = nothing. */
  switchedOff?: () => Promise<BotSwitchOff | null>;
}

export type TelegramOutcome =
  | { kind: "invalid_update" }
  | { kind: "ignored"; reason: "unsupported_update" | "not_owner" }
  | { kind: "unauthorized" }
  | { kind: "switched_off" }
  | { kind: "duplicate" }
  | { kind: "help_sent" }
  | { kind: "unknown_action" }
  | { kind: "resolved"; action: TransferAction; transferId: string; alreadyResolved: boolean }
  | { kind: "failed"; action: TransferAction; transferId: string; code: TransferFailureCode }
  | { kind: "error"; stage: "claim" };

const REJECT_REASON = "Rechazado desde Telegram";

function isOwner(ownerChatId: string, userId: number | undefined, chatId: number | undefined): boolean {
  return (userId !== undefined && String(userId) === ownerChatId) || (chatId !== undefined && String(chatId) === ownerChatId);
}

async function attempt(label: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    if (isMessageNotModified(err)) return;
    log.warn("bot.telegram.call_failed", { call: label }, err);
  }
}

export async function handleTelegramUpdate(raw: unknown, deps: TelegramWebhookDeps): Promise<TelegramOutcome> {
  const parsed = TelegramUpdateSchema.safeParse(raw);
  if (!parsed.success) return { kind: "invalid_update" };
  const update = parsed.data;
  if (update.callback_query) return handleCallback(update.update_id, update.callback_query, deps);
  if (update.message) return handleMessage(update.update_id, update.message, deps);
  return { kind: "ignored", reason: "unsupported_update" };
}

async function claim(deps: TelegramWebhookDeps, updateId: number): Promise<boolean | "error"> {
  try {
    return await deps.store.claimWebhookEvent("telegram", String(updateId));
  } catch (err) {
    log.error("bot.telegram.claim_failed", {}, err);
    return "error";
  }
}

async function handleMessage(updateId: number, msg: TelegramMessage, deps: TelegramWebhookDeps): Promise<TelegramOutcome> {
  // Strangers get no answer at all (no information leak, no spam amplification).
  if (!isOwner(deps.ownerChatId, msg.from?.id, msg.chat.id)) return { kind: "ignored", reason: "not_owner" };
  if (await deps.switchedOff?.()) return { kind: "switched_off" };
  const fresh = await claim(deps, updateId);
  if (fresh === "error") return { kind: "error", stage: "claim" };
  if (!fresh) return { kind: "duplicate" };
  await attempt("sendMessage(help)", () => deps.api.sendMessage({ chatId: msg.chat.id, text: escapeHtml(telegramHelpText(deps.locale)) }));
  return { kind: "help_sent" };
}

async function runAction(store: TransferStore, action: TransferAction, transferId: string): Promise<TransferActionResult> {
  try {
    return action === "approve" ? await store.approve(transferId) : await store.reject(transferId, REJECT_REASON);
  } catch (err) {
    log.error("bot.telegram.action_failed", { action }, err);
    return { ok: false, code: "RPC_ERROR" };
  }
}

/** The action's outcome; a successful one carries the shop names its texts need. */
type Resolution = { ok: true; data: TransferRpcResult; shops: TransferShops } | TransferFailure;

async function resolve(store: TransferStore, action: TransferAction, transferId: string): Promise<Resolution> {
  const result = await runAction(store, action, transferId);
  if (!result.ok) return result;
  const shops = await store.shopNames();
  return { ...result, shops: { toShopName: shopName(shops, result.data.to_shop_id), fromShopName: shopName(shops, result.data.from_shop_id) } };
}

interface Presentation {
  toast: ToastKind;
  /** Show the toast as a modal alert with this longer text instead. */
  alert: string | null;
  /** null -> keep the message (and its keyboard) untouched so the owner can retry. */
  result: ResultLineKind | null;
  /** New chat message to post (the spec reply), or null. */
  reply: string | null;
}

function present(locale: BotLocale, action: TransferAction, result: Resolution): Presentation {
  if (result.ok) {
    if (result.data.already_resolved) {
      const approved = result.data.status === "approved";
      // Said in the toast only: never post the approval reply twice.
      return {
        toast: approved ? "already_approved" : "already_rejected",
        alert: alreadyResolvedReply(locale, approved ? "approved" : "rejected"),
        result: approved ? "approved_earlier" : "rejected_earlier",
        reply: null,
      };
    }
    return action === "approve"
      ? { toast: "approved", alert: null, result: "approved", reply: approvalReply(locale, result.shops) }
      : { toast: "rejected", alert: null, result: "rejected", reply: rejectionReply(locale, result.shops) };
  }
  switch (result.code) {
    case "TRANSFER_NOT_FOUND":
      return { toast: "not_found", alert: null, result: "not_found", reply: null };
    case "TRANSFER_ALREADY_REJECTED":
      return { toast: "conflict", alert: conflictReply(locale, "rejected"), result: "rejected_earlier", reply: null };
    case "TRANSFER_ALREADY_APPROVED":
      return { toast: "conflict", alert: conflictReply(locale, "approved"), result: "approved_earlier", reply: null };
    case "TRANSFER_EXCEEDS_STOCK":
      // The buttons stay: stock may arrive. Telegram cuts an alert at 200 characters.
      return { toast: "error", alert: notEnoughStockReply(locale, result.shortfall).slice(0, 200), result: null, reply: null };
    case "RPC_ERROR":
      return { toast: "error", alert: noAnswerReply(locale), result: null, reply: null };
    default: {
      const unreachable: never = result;
      throw new Error(`unhandled transfer failure ${JSON.stringify(unreachable)}`);
    }
  }
}

async function handleCallback(updateId: number, cq: TelegramCallbackQuery, deps: TelegramWebhookDeps): Promise<TelegramOutcome> {
  const { api, locale } = deps;
  const chatId = cq.message?.chat.id;

  if (!isOwner(deps.ownerChatId, cq.from.id, chatId)) {
    await attempt("answerCallbackQuery(unauthorized)", () => api.answerCallbackQuery({ callbackQueryId: cq.id, text: unauthorizedText(locale) }));
    return { kind: "unauthorized" };
  }

  // Buttons of older messages stay tappable: a switched-off bot changes nothing.
  const off = await deps.switchedOff?.();
  if (off) {
    await attempt("answerCallbackQuery(switched_off)", () => api.answerCallbackQuery({ callbackQueryId: cq.id, text: switchedOffReply(locale, off), showAlert: true }));
    return { kind: "switched_off" };
  }

  const fresh = await claim(deps, updateId);
  if (fresh === "error") {
    await attempt("answerCallbackQuery(error)", () => api.answerCallbackQuery({ callbackQueryId: cq.id, text: callbackToast(locale, "error") }));
    return { kind: "error", stage: "claim" };
  }
  if (!fresh) return { kind: "duplicate" };

  const command = parseActionData(cq.data);
  if (!command) {
    await attempt("answerCallbackQuery(unknown)", () => api.answerCallbackQuery({ callbackQueryId: cq.id, text: callbackToast(locale, "unknown_action") }));
    return { kind: "unknown_action" };
  }

  const result = await resolve(deps.store, command.action, command.transferId);
  const view = present(locale, command.action, result);

  await attempt("answerCallbackQuery", () =>
    api.answerCallbackQuery({ callbackQueryId: cq.id, text: view.alert ?? callbackToast(locale, view.toast), showAlert: view.alert !== null }),
  );

  if (view.result && cq.message) {
    const message = cq.message;
    const original = message.text
      ? escapeHtml(message.text)
      : result.ok
        ? `<b>${escapeHtml(transferRequestHeadline(locale, { ...result.shops, productName: result.data.product_name, crates: result.data.crates_requested }))}</b>`
        : null;
    const status = `<b>${escapeHtml(resultLine(locale, view.result))}</b>`;
    const text = original ? `${original}\n\n${status}` : status;
    await attempt("editMessageText", () => api.editMessageText({ chatId: message.chat.id, messageId: message.message_id, text }));
  }

  if (view.reply) {
    const reply = view.reply;
    await attempt("sendMessage(reply)", () => api.sendMessage({ chatId: chatId ?? deps.ownerChatId, text: escapeHtml(reply) }));
  }

  return result.ok
    ? { kind: "resolved", action: command.action, transferId: command.transferId, alreadyResolved: result.data.already_resolved }
    : { kind: "failed", action: command.action, transferId: command.transferId, code: result.code };
}
