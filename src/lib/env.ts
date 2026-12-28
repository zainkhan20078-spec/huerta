import { z } from "zod";
import { isPublicDemoRequested, PUBLIC_DEMO_OFF } from "./public-demo/config";

/**
 * Lazy, per-feature environment access.
 *
 * Rules (ARCHITECTURE.md §6):
 * - Never read process.env at module top level: `next build` must succeed with no env set.
 * - Each getter validates only the variables its feature needs and throws ConfigError
 *   with a precise message when something is missing.
 * - Optional getters return null when the variable is unset and throw ConfigError when it
 *   is set but invalid (a typo must never silently switch a feature off).
 * - assertProductionEnv() runs every getter once at server start (src/instrumentation.ts).
 * - Server-only secrets must never be imported into client components. The only values
 *   safe for the browser are the two NEXT_PUBLIC_* ones in getPublicSupabaseEnv().
 */

export class ConfigError extends Error {
  readonly code = "CONFIG_ERROR";
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/**
 * The environment variable behind each schema field, so a ConfigError names what to fix
 * ("SUPABASE_SERVICE_ROLE_KEY: missing") instead of the field ("serviceRoleKey").
 */
const ENV_NAMES = {
  url: "NEXT_PUBLIC_SUPABASE_URL",
  anonKey: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  serviceRoleKey: "SUPABASE_SERVICE_ROLE_KEY",
  apiKey: "GEMINI_API_KEY",
  model: "GEMINI_MODEL",
  authSecret: "AUTH_SECRET",
  ownerPin: "OWNER_PIN",
  staffPin: "STAFF_PIN",
  cronSecret: "CRON_SECRET",
  provider: "BOT_PROVIDER",
  locale: "BOT_LOCALE",
  botToken: "TELEGRAM_BOT_TOKEN",
  ownerChatId: "TELEGRAM_OWNER_CHAT_ID",
  webhookSecret: "TELEGRAM_WEBHOOK_SECRET",
  accountSid: "TWILIO_ACCOUNT_SID",
  authToken: "TWILIO_AUTH_TOKEN",
  whatsappFrom: "TWILIO_WHATSAPP_FROM",
  ownerWhatsappTo: "OWNER_WHATSAPP_TO",
  transferContentSid: "TWILIO_TRANSFER_CONTENT_SID",
  publicBaseUrl: "PUBLIC_BASE_URL",
} as const;

type EnvField = keyof typeof ENV_NAMES;

/** Raw values by schema field. A field missing from ENV_NAMES does not compile. */
type EnvValues = Partial<Record<EnvField, string | undefined>>;

function isEnvField(key: PropertyKey | undefined): key is EnvField {
  return typeof key === "string" && Object.hasOwn(ENV_NAMES, key);
}

/** "SUPABASE_SERVICE_ROLE_KEY: missing", "OWNER_PIN: must be exactly 4 digits". Never includes the value. */
function describeIssue(issue: { path: readonly PropertyKey[]; message: string }, values: EnvValues): string {
  const field = issue.path[0];
  if (!isEnvField(field)) return `${issue.path.map(String).join(".")}: ${issue.message}`;
  const raw = values[field];
  return `${ENV_NAMES[field]}: ${raw === undefined || raw.trim() === "" ? "missing" : issue.message}`;
}

function parseEnv<T extends z.ZodType>(feature: string, schema: T, values: EnvValues): z.infer<T> {
  const result = schema.safeParse(values);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => describeIssue(issue, values)).join("; ");
    throw new ConfigError(`[${feature}] invalid or missing environment variables — ${problems}`);
  }
  return result.data;
}

const nonEmpty = z.string().trim().min(1);
const pin4 = z.string().regex(/^\d{4}$/, "must be exactly 4 digits");
const atLeast = (minLength: number) => z.string().min(minLength, `must be at least ${minLength} characters`);

/** Safe for client bundles (inlined at build time by Next.js). */
export function getPublicSupabaseEnv(): { url: string; anonKey: string } {
  return parseEnv(
    "supabase-public",
    z.object({ url: z.url(), anonKey: nonEmpty }),
    {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    },
  );
}

export function getSupabaseServiceEnv(): { url: string; serviceRoleKey: string } {
  return parseEnv(
    "supabase-service",
    z.object({ url: z.url(), serviceRoleKey: nonEmpty }),
    {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    },
  );
}

/** null when unset; ConfigError naming the variable `name` when set but shorter than `minLength`. */
function optionalSecret(feature: string, name: string, value: string | undefined, minLength: number): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (v.length < minLength) throw new ConfigError(`[${feature}] invalid environment variable — ${name}: must be at least ${minLength} characters`);
  return v;
}

/** Optional: enables PIN-authenticated Supabase Realtime for POS/admin browsers. */
export function getSupabaseJwtSecret(): string | null {
  return optionalSecret("supabase-jwt-secret", "SUPABASE_JWT_SECRET", process.env.SUPABASE_JWT_SECRET, 32);
}

export function getGeminiEnv(): { apiKey: string; model: string } {
  return parseEnv(
    "gemini",
    z.object({ apiKey: nonEmpty, model: nonEmpty.default("gemini-2.5-flash") }),
    {
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL || undefined,
    },
  );
}

export function getAuthEnv(): { authSecret: string; ownerPin: string; staffPin: string } {
  return parseEnv(
    "auth",
    z
      .object({
        authSecret: atLeast(32),
        ownerPin: pin4,
        staffPin: pin4,
      })
      .refine((v) => v.ownerPin !== v.staffPin, { message: "must differ from OWNER_PIN", path: ["staffPin"] }),
    {
      authSecret: process.env.AUTH_SECRET,
      ownerPin: process.env.OWNER_PIN,
      staffPin: process.env.STAFF_PIN,
    },
  );
}

/** Only the signing secret (session.ts and proxy.ts), so the proxy does not fail on unrelated PIN config. */
export function getAuthSecret(): string {
  return parseEnv("auth-secret", z.object({ authSecret: atLeast(32) }), {
    authSecret: process.env.AUTH_SECRET,
  }).authSecret;
}

export function getCronSecret(): string {
  return parseEnv("cron", z.object({ cronSecret: atLeast(16) }), {
    cronSecret: process.env.CRON_SECRET,
  }).cronSecret;
}

/** Optional shared secret for machine callers (n8n) of internal endpoints. */
export function getInternalApiSecret(): string | null {
  return optionalSecret("internal-api", "INTERNAL_API_SECRET", process.env.INTERNAL_API_SECRET, 16);
}

export type BotProvider = "telegram" | "whatsapp";
export type BotLocale = "es" | "en";

export function getBotSettings(): { provider: BotProvider; locale: BotLocale } {
  return parseEnv(
    "bot",
    z.object({
      provider: z.enum(["telegram", "whatsapp"]).default("telegram"),
      locale: z.enum(["es", "en"]).default("es"),
    }),
    {
      provider: process.env.BOT_PROVIDER || undefined,
      locale: process.env.BOT_LOCALE || undefined,
    },
  );
}

export function getTelegramEnv(): { botToken: string; ownerChatId: string; webhookSecret: string } {
  return parseEnv(
    "telegram",
    z.object({
      botToken: nonEmpty,
      ownerChatId: z.string().regex(/^-?\d+$/, "must be a numeric chat id"),
      webhookSecret: z.string().regex(/^[A-Za-z0-9_-]{16,256}$/, "16-256 chars of A-Z a-z 0-9 _ -"),
    }),
    {
      botToken: process.env.TELEGRAM_BOT_TOKEN,
      ownerChatId: process.env.TELEGRAM_OWNER_CHAT_ID,
      webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET,
    },
  );
}

export function getTwilioEnv(): {
  accountSid: string;
  authToken: string;
  whatsappFrom: string;
  ownerWhatsappTo: string;
  transferContentSid: string | null;
  publicBaseUrl: string;
} {
  return parseEnv(
    "twilio",
    z.object({
      accountSid: z.string().regex(/^AC[0-9a-fA-F]{32}$/, "must look like AC + 32 hex chars"),
      authToken: nonEmpty,
      whatsappFrom: z.string().regex(/^whatsapp:\+\d{6,15}$/, "must be whatsapp:+<E.164>"),
      ownerWhatsappTo: z.string().regex(/^whatsapp:\+\d{6,15}$/, "must be whatsapp:+<E.164>"),
      transferContentSid: z
        .string()
        .regex(/^HX[0-9a-fA-F]{32}$/)
        .nullable()
        .default(null),
      publicBaseUrl: z.url(),
    }),
    {
      accountSid: process.env.TWILIO_ACCOUNT_SID,
      authToken: process.env.TWILIO_AUTH_TOKEN,
      whatsappFrom: process.env.TWILIO_WHATSAPP_FROM,
      ownerWhatsappTo: process.env.OWNER_WHATSAPP_TO,
      transferContentSid: process.env.TWILIO_TRANSFER_CONTENT_SID || undefined,
      publicBaseUrl: process.env.PUBLIC_BASE_URL,
    },
  );
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/** The owner channel's own variables, for the provider BOT_PROVIDER selects. */
function getSelectedBotEnv(): unknown {
  return getBotSettings().provider === "telegram" ? getTelegramEnv() : getTwilioEnv();
}

/**
 * Runs every getter a production deploy needs and throws ONE ConfigError listing every
 * problem, so a misconfigured deploy fails at start instead of at the first request.
 */
export function assertProductionEnv(): void {
  // A mistyped flag must not be read as "a real shop": that would ask for the shop's own PINs
  // and bot secrets, and someone would copy them into the public demo. Checked before anything.
  const flag = process.env.PUBLIC_DEMO;
  if (flag !== undefined && flag !== "1" && !PUBLIC_DEMO_OFF.includes(flag)) {
    throw new ConfigError("Production environment is not valid:\n- PUBLIC_DEMO: must be exactly 1 (the public demo), or not set, 0, false or off");
  }
  // The public demo (docs/PUBLIC_DEMO.md) calls no Gemini or bot, so it needs none of their
  // secrets (src/lib/public-demo/startup.ts even refuses them).
  const demo = isPublicDemoRequested();
  const getters: ReadonlyArray<() => unknown> = [
    getPublicSupabaseEnv,
    getSupabaseServiceEnv,
    getSupabaseJwtSecret,
    demo ? getAuthSecret : getAuthEnv, // the demo's PINs are constants
    getCronSecret,
    getInternalApiSecret,
    ...(demo ? [] : [getGeminiEnv, getSelectedBotEnv]),
  ];
  const problems: string[] = [];
  for (const getter of getters) {
    try {
      getter();
    } catch (err) {
      if (!(err instanceof ConfigError)) throw err;
      problems.push(err.message);
    }
  }
  if (problems.length > 0) throw new ConfigError(`Production environment is not valid:\n- ${problems.join("\n- ")}`);
}
