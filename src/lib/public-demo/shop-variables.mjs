/**
 * Every variable of a real shop (.env.example, tests/public-demo/build.test.ts). The public demo has
 * PUBLIC_DEMO and nothing else: beside any of these it is not built (scripts/build-public-demo.mjs),
 * and a demo server that finds one forgets it (./lockdown.ts).
 */
export const SHOP_VARIABLES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_JWT_SECRET",
  "AUTH_SECRET",
  "OWNER_PIN",
  "STAFF_PIN",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "CRON_SECRET",
  "INTERNAL_API_SECRET",
  "BOT_PROVIDER",
  "BOT_LOCALE",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_OWNER_CHAT_ID",
  "TELEGRAM_WEBHOOK_SECRET",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_WHATSAPP_FROM",
  "OWNER_WHATSAPP_TO",
  "TWILIO_TRANSFER_CONTENT_SID",
  "PUBLIC_BASE_URL",
];
