import "server-only";
import { z } from "zod";
import type { BotLocale } from "@/lib/env";
import { log } from "@/lib/log";
import { shopName } from "@/lib/shops";
import { parseActionData, parseTextCommand, resolvePrefix, type TransferAction } from "./commands";
import {
  alreadyResolvedReply,
  ambiguousCode,
  approvalReply,
  conflictReply,
  errorReply,
  noAnswerReply,
  noPendingWithCode,
  notEnoughStockReply,
  notFoundReply,
  rejectionReply,
  switchedOffReply,
  whatsappHelpText,
  type BotSwitchOff,
} from "./messages";
import type { TransferActionResult, TransferFailure, TransferFailureCode, TransferStore } from "./transfer-store";

/**
 * Twilio WhatsApp inbound logic, after the route verified X-Twilio-Signature.
 * Only OWNER_WHATSAPP_TO may act. Actions come from a quick-reply ButtonPayload
 * ("approve:<uuid>") or typed text ("APROBAR 1a2b3c4d"). The return value is the
 * text for the TwiML <Message> reply (null = acknowledge silently).
 */

export interface TwilioWebhookDeps {
  ownerWhatsappTo: string;
  locale: BotLocale;
  store: TransferStore;
  /** What is switched off in "Funciones", if it stops the bot; absent = nothing. */
  switchedOff?: () => Promise<BotSwitchOff | null>;
}

export type TwilioOutcome =
  | { kind: "invalid_payload" }
  | { kind: "not_owner" }
  | { kind: "duplicate" }
  | { kind: "switched_off" }
  | { kind: "help" }
  | { kind: "no_match"; code: string }
  | { kind: "ambiguous"; code: string; count: number }
  | { kind: "resolved"; action: TransferAction; transferId: string; alreadyResolved: boolean }
  | { kind: "failed"; action: TransferAction; transferId: string; code: TransferFailureCode }
  | { kind: "error"; stage: "claim" | "lookup" };

export interface TwilioHandling {
  outcome: TwilioOutcome;
  reply: string | null;
}

const REJECT_REASON = "Rechazado desde WhatsApp";

/** The WhatsApp reply when approving or rejecting failed. */
function failureReply(locale: BotLocale, failure: TransferFailure): string {
  switch (failure.code) {
    case "TRANSFER_NOT_FOUND":
      return notFoundReply(locale);
    case "TRANSFER_ALREADY_REJECTED":
      return conflictReply(locale, "rejected");
    case "TRANSFER_ALREADY_APPROVED":
      return conflictReply(locale, "approved");
    case "TRANSFER_EXCEEDS_STOCK":
      return notEnoughStockReply(locale, failure.shortfall);
    case "RPC_ERROR":
      return noAnswerReply(locale);
    default: {
      const unreachable: never = failure;
      throw new Error(`unhandled transfer failure ${JSON.stringify(unreachable)}`);
    }
  }
}

const InboundSchema = z.object({
  From: z.string().min(1),
  MessageSid: z.string().min(1).max(64),
  Body: z.string().optional(),
  ButtonPayload: z.string().optional(),
});

/** Collapses repeated form keys (last wins) — Twilio never repeats the fields we read. */
function toRecord(params: ReadonlyArray<readonly [string, string]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of params) out[k] = v;
  return out;
}

export async function handleTwilioMessage(params: ReadonlyArray<readonly [string, string]>, deps: TwilioWebhookDeps): Promise<TwilioHandling> {
  const { locale, store } = deps;
  const parsed = InboundSchema.safeParse(toRecord(params));
  if (!parsed.success) return { outcome: { kind: "invalid_payload" }, reply: null };
  const msg = parsed.data;

  if (msg.From !== deps.ownerWhatsappTo) return { outcome: { kind: "not_owner" }, reply: null };

  let fresh: boolean;
  try {
    fresh = await store.claimWebhookEvent("twilio", msg.MessageSid);
  } catch (err) {
    log.error("bot.twilio.claim_failed", {}, err);
    return { outcome: { kind: "error", stage: "claim" }, reply: errorReply(locale) };
  }
  if (!fresh) return { outcome: { kind: "duplicate" }, reply: null };

  // A switched-off bot changes nothing; only a command gets an answer saying so.
  const off = await deps.switchedOff?.();
  if (off) {
    const asked = parseActionData(msg.ButtonPayload) ?? parseActionData(msg.Body) ?? parseTextCommand(msg.Body);
    return { outcome: { kind: "switched_off" }, reply: asked ? switchedOffReply(locale, off) : null };
  }

  let command = parseActionData(msg.ButtonPayload) ?? parseActionData(msg.Body);
  if (!command) {
    const typed = parseTextCommand(msg.Body);
    if (!typed) return { outcome: { kind: "help" }, reply: whatsappHelpText(locale) };
    let candidates: string[];
    try {
      candidates = await store.findPendingIdsByPrefix(typed.code);
    } catch (err) {
      log.error("bot.twilio.lookup_failed", {}, err);
      return { outcome: { kind: "error", stage: "lookup" }, reply: errorReply(locale) };
    }
    const resolution = resolvePrefix(typed.code, candidates);
    if (resolution.kind === "none") return { outcome: { kind: "no_match", code: typed.code }, reply: noPendingWithCode(locale, typed.code) };
    if (resolution.kind === "ambiguous") {
      return { outcome: { kind: "ambiguous", code: typed.code, count: resolution.count }, reply: ambiguousCode(locale, typed.code, resolution.count) };
    }
    command = { action: typed.action, transferId: resolution.transferId };
  }

  let result: TransferActionResult;
  try {
    result = command.action === "approve" ? await store.approve(command.transferId) : await store.reject(command.transferId, REJECT_REASON);
  } catch (err) {
    log.error("bot.twilio.action_failed", { action: command.action }, err);
    result = { ok: false, code: "RPC_ERROR" };
  }

  if (!result.ok) {
    return { outcome: { kind: "failed", action: command.action, transferId: command.transferId, code: result.code }, reply: failureReply(locale, result) };
  }

  const outcome: TwilioOutcome = {
    kind: "resolved",
    action: command.action,
    transferId: command.transferId,
    alreadyResolved: result.data.already_resolved,
  };
  if (result.data.already_resolved) {
    return { outcome, reply: alreadyResolvedReply(locale, result.data.status === "approved" ? "approved" : "rejected") };
  }
  const shops = await store.shopNames();
  const names = { toShopName: shopName(shops, result.data.to_shop_id), fromShopName: shopName(shops, result.data.from_shop_id) };
  return { outcome, reply: command.action === "approve" ? approvalReply(locale, names) : rejectionReply(locale, names) };
}
