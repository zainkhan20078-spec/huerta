import "server-only";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { safeEqual } from "@/lib/auth/bearer";
import type { BotLocale } from "@/lib/env";
import { balanceFenceChunks, chunkText, escapeXml } from "./format";
import { transferShortCode, whatsappReplyHint } from "./messages";

export { escapeXml } from "./format";
export { transferShortCode } from "./messages";

/**
 * Twilio Programmable Messaging (WhatsApp) over plain fetch:
 * form-urlencoded POST to /2010-04-01/Accounts/{sid}/Messages.json with Basic auth.
 * Never log the auth token or the Authorization header.
 */

/** Twilio rejects bodies over 1600 chars; keep headroom for re-balanced ``` fences. */
export const WHATSAPP_MAX_MESSAGE_CHARS = 1500;
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_API_BASE = "https://api.twilio.com";

export type TwilioErrorCode = "TWILIO_TIMEOUT" | "TWILIO_NETWORK" | "TWILIO_API" | "TWILIO_BAD_RESPONSE";

export class TwilioApiError extends Error {
  constructor(
    readonly code: TwilioErrorCode,
    message: string,
    readonly httpStatus: number | null = null,
    readonly twilioCode: number | null = null,
  ) {
    super(message);
    this.name = "TwilioApiError";
  }
}

const MessageResourceSchema = z.object({
  sid: z.string().regex(/^(SM|MM)[0-9a-fA-F]{32}$/),
  status: z.string(),
});

const TwilioErrorSchema = z.object({
  code: z.number().optional(),
  message: z.string().optional(),
  status: z.number().optional(),
});

export interface TwilioClientOptions {
  accountSid: string;
  authToken: string;
  /** whatsapp:+E.164 sender (TWILIO_WHATSAPP_FROM). */
  from: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  apiBaseUrl?: string;
}

export interface TwilioApi {
  /** Sends `body` (chunked at 1500 chars, in order) and returns the message SIDs. */
  sendText(params: { to: string; body: string }): Promise<string[]>;
  /** Sends a Content API template (e.g. quick-reply buttons) with its variables. */
  sendContent(params: { to: string; contentSid: string; variables: Record<string, string> }): Promise<string>;
}

/** Splits a WhatsApp body into Twilio-sized chunks keeping ``` blocks balanced. */
export function chunkWhatsappText(text: string): string[] {
  return balanceFenceChunks(chunkText(text, WHATSAPP_MAX_MESSAGE_CHARS - 8));
}

export function createTwilioApi(options: TwilioClientOptions): TwilioApi {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const base = (options.apiBaseUrl ?? DEFAULT_API_BASE).replace(/\/+$/, "");
  const url = `${base}/2010-04-01/Accounts/${encodeURIComponent(options.accountSid)}/Messages.json`;
  const authorization = `Basic ${Buffer.from(`${options.accountSid}:${options.authToken}`, "utf8").toString("base64")}`;

  async function createMessage(form: Record<string, string>): Promise<string> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: { authorization, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form).toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      throw new TwilioApiError(isTimeout ? "TWILIO_TIMEOUT" : "TWILIO_NETWORK", `Twilio: ${isTimeout ? "timeout" : "network error"}`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new TwilioApiError("TWILIO_BAD_RESPONSE", "Twilio: non-JSON response", response.status);
    }
    if (!response.ok) {
      const e = TwilioErrorSchema.safeParse(body);
      const twilioCode = e.success ? (e.data.code ?? null) : null;
      const message = e.success ? (e.data.message ?? "unknown error") : "unknown error";
      throw new TwilioApiError("TWILIO_API", `Twilio ${response.status} (${twilioCode ?? "-"}): ${message}`, response.status, twilioCode);
    }
    const parsed = MessageResourceSchema.safeParse(body);
    if (!parsed.success) throw new TwilioApiError("TWILIO_BAD_RESPONSE", "Twilio: unexpected response shape", response.status);
    return parsed.data.sid;
  }

  return {
    async sendText({ to, body }) {
      const sids: string[] = [];
      for (const chunk of chunkWhatsappText(body)) {
        sids.push(await createMessage({ From: options.from, To: to, Body: chunk }));
      }
      return sids;
    },
    async sendContent({ to, contentSid, variables }) {
      return createMessage({ From: options.from, To: to, ContentSid: contentSid, ContentVariables: JSON.stringify(variables) });
    },
  };
}

export interface TransferRequestWhatsapp {
  to: string;
  transferId: string;
  /** Single-line summary for template variable {{1}} (no newlines). */
  summary: string;
  /** Full WhatsApp-styled body used when no Content template is configured. */
  body: string;
  locale: BotLocale;
  /** TWILIO_TRANSFER_CONTENT_SID; null -> plain text with reply instructions. */
  contentSid: string | null;
}

/**
 * Content template (quick replies) when configured: variables {"1": summary, "2": transferId};
 * its buttons carry ids "approve:{{2}}" / "reject:{{2}}". Otherwise plain text ending with
 * "Responde APROBAR <code> o RECHAZAR <code>". Returns the SID of the actionable message.
 */
export async function sendTransferRequest(api: TwilioApi, req: TransferRequestWhatsapp): Promise<string> {
  if (req.contentSid) {
    return api.sendContent({ to: req.to, contentSid: req.contentSid, variables: { "1": req.summary, "2": req.transferId } });
  }
  const hint = whatsappReplyHint(req.locale, transferShortCode(req.transferId));
  const sids = await api.sendText({ to: req.to, body: `${req.body}\n\n${hint}` });
  const last = sids.at(-1);
  if (!last) throw new TwilioApiError("TWILIO_BAD_RESPONSE", "Twilio: nothing was sent");
  return last;
}

// ---------------------------------------------------------------------------
// Webhook signature (https://www.twilio.com/docs/usage/security#validating-requests)
// ---------------------------------------------------------------------------

/**
 * base64(HMAC-SHA1(authToken, url + concat(sorted(key + value)))). Parameters are
 * sorted by name (case-sensitive, code-unit order) and, for repeated names, by value.
 */
export function computeTwilioSignature(url: string, params: ReadonlyArray<readonly [string, string]>, authToken: string): string {
  const sorted = [...params].sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  const data = url + sorted.map(([k, v]) => k + v).join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

/** Constant-time check of the X-Twilio-Signature header. */
export function verifyTwilioSignature(
  url: string,
  params: ReadonlyArray<readonly [string, string]>,
  signature: string | null | undefined,
  authToken: string,
): boolean {
  if (!signature) return false;
  return safeEqual(computeTwilioSignature(url, params, authToken), signature.trim());
}

/** The URL Twilio signed: the configured public origin + the request path and query. */
export function twilioSignedUrl(publicBaseUrl: string, requestUrl: string): string {
  const u = new URL(requestUrl);
  return `${publicBaseUrl.replace(/\/+$/, "")}${u.pathname}${u.search}`;
}

/** TwiML reply. `null` -> empty <Response/> (acknowledge without replying). */
export function twimlMessage(text: string | null): string {
  const inner = text === null ? "" : `<Message>${escapeXml(text)}</Message>`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
}
