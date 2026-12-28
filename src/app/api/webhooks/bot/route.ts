import { notAuthorized } from "@/lib/auth/auth-error";
import { safeEqual } from "@/lib/auth/bearer";
import { getBotLocale } from "@/lib/bot";
import { errorReply, type BotSwitchOff } from "@/lib/bot/messages";
import { createTelegramApi } from "@/lib/bot/telegram";
import { handleTelegramUpdate } from "@/lib/bot/telegram-webhook";
import { createTransferStore } from "@/lib/bot/transfer-store";
import { handleTwilioMessage } from "@/lib/bot/twilio-webhook";
import { twilioSignedUrl, twimlMessage, verifyTwilioSignature } from "@/lib/bot/whatsapp";
import { getTelegramEnv, getTwilioEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { loadFeatureOverrides } from "@/lib/features/server";
import { isOn } from "@/lib/features/resolve";
import { jsonOk, readJson, route } from "@/lib/http";
import { log } from "@/lib/log";
import { isPublicDemo } from "@/lib/public-demo/state";
import { getServiceClient } from "@/lib/supabase/server";

export const maxDuration = 30;

const TELEGRAM_SECRET_HEADER = "x-telegram-bot-api-secret-token";
const TWILIO_SIGNATURE_HEADER = "x-twilio-signature";

/** The owner switched off the messages or the transfers: old approve/reject buttons do nothing. */
async function botSwitchedOff(): Promise<BotSwitchOff | null> {
  const overrides = await loadFeatureOverrides();
  if (!isOn(overrides, "owner_messages")) return "alerts";
  return isOn(overrides, "transfers") ? null : "transfers";
}

/**
 * Owner bot webhook (spec §S5.1). Dispatches on the provider's auth header:
 *   X-Telegram-Bot-Api-Secret-Token -> Telegram update (callback buttons)
 *   X-Twilio-Signature              -> Twilio WhatsApp inbound message
 * Unauthenticated calls get 401/403. After authentication it ALWAYS answers 200, even
 * when handling fails: providers retry every non-2xx answer, and a retry storm must not
 * repeat a half-done approval (de-duplication is done with claim_webhook_event).
 */
export const POST = route("webhooks/bot", async (request) => {
  // The public demo talks to no bot.
  if (await isPublicDemo()) throw notAuthorized();
  if (request.headers.has(TELEGRAM_SECRET_HEADER)) return handleTelegram(request);
  if (request.headers.has(TWILIO_SIGNATURE_HEADER)) return handleTwilio(request);
  throw notAuthorized();
});

async function handleTelegram(request: Request): Promise<Response> {
  const env = getTelegramEnv();
  if (!safeEqual(request.headers.get(TELEGRAM_SECRET_HEADER) ?? "", env.webhookSecret)) throw notAuthorized();
  const update = await readJson(request); // validated by handleTelegramUpdate

  // Always 200 after authentication (see above): failures are logged, never answered.
  try {
    const outcome = await handleTelegramUpdate(update, {
      ownerChatId: env.ownerChatId,
      locale: getBotLocale(),
      api: createTelegramApi({ botToken: env.botToken }),
      store: createTransferStore(getServiceClient()),
      switchedOff: botSwitchedOff,
    });
    if (outcome.kind === "invalid_update" || outcome.kind === "error" || outcome.kind === "unauthorized") {
      log.warn("webhooks.bot.telegram_not_processed", { kind: outcome.kind });
    }
  } catch (err) {
    log.error("webhooks.bot.telegram_failed", {}, err);
  }
  return jsonOk({ ok: true });
}

async function handleTwilio(request: Request): Promise<Response> {
  const env = getTwilioEnv();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new AppError(400, "VALIDATION_ERROR", "Formulario no válido.");
  }
  const params: Array<[string, string]> = [];
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") params.push([key, value]);
  }
  const signedUrl = twilioSignedUrl(env.publicBaseUrl, request.url);
  if (!verifyTwilioSignature(signedUrl, params, request.headers.get(TWILIO_SIGNATURE_HEADER), env.authToken)) {
    throw new AppError(403, "INVALID_SIGNATURE", "Firma no válida.");
  }

  // Always 200 after authentication (see above): the owner gets a generic error reply instead.
  const locale = getBotLocale();
  let reply: string | null;
  try {
    const result = await handleTwilioMessage(params, {
      ownerWhatsappTo: env.ownerWhatsappTo,
      locale,
      store: createTransferStore(getServiceClient()),
      switchedOff: botSwitchedOff,
    });
    if (result.outcome.kind === "invalid_payload" || result.outcome.kind === "error") {
      log.warn("webhooks.bot.twilio_not_processed", { kind: result.outcome.kind });
    }
    reply = result.reply;
  } catch (err) {
    log.error("webhooks.bot.twilio_failed", {}, err);
    reply = errorReply(locale);
  }
  return new Response(twimlMessage(reply), { status: 200, headers: { "content-type": "text/xml; charset=utf-8" } });
}
