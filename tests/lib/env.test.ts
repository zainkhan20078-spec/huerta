import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertProductionEnv, ConfigError, getAuthEnv, getInternalApiSecret, getSupabaseJwtSecret } from "@/lib/env";

/** Every variable a production deploy needs, valid (Telegram as the owner channel). */
const VALID_ENV: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  AUTH_SECRET: "a".repeat(32),
  OWNER_PIN: "2468",
  STAFF_PIN: "1357",
  CRON_SECRET: "c".repeat(16),
  GEMINI_API_KEY: "gemini-key",
  BOT_PROVIDER: "telegram",
  TELEGRAM_BOT_TOKEN: "123:TOKEN",
  TELEGRAM_OWNER_CHAT_ID: "42",
  TELEGRAM_WEBHOOK_SECRET: "w".repeat(24),
  SUPABASE_JWT_SECRET: "",
  INTERNAL_API_SECRET: "",
};

function stubEnv(overrides: Record<string, string> = {}): void {
  for (const [name, value] of Object.entries({ ...VALID_ENV, ...overrides })) vi.stubEnv(name, value);
}

/** The ConfigError message `run` throws ("" when it does not throw one). */
function configErrorMessage(run: () => unknown): string {
  try {
    run();
  } catch (err) {
    if (err instanceof ConfigError) return err.message;
    throw err;
  }
  return "";
}

beforeEach(() => stubEnv());
afterEach(() => vi.unstubAllEnvs());

describe("optional secrets", () => {
  it("are null when unset", () => {
    expect(getSupabaseJwtSecret()).toBeNull();
    expect(getInternalApiSecret()).toBeNull();
  });

  it("are returned trimmed when valid", () => {
    stubEnv({ SUPABASE_JWT_SECRET: ` ${"j".repeat(32)} `, INTERNAL_API_SECRET: "i".repeat(16) });
    expect(getSupabaseJwtSecret()).toBe("j".repeat(32));
    expect(getInternalApiSecret()).toBe("i".repeat(16));
  });

  it("throw ConfigError when set but too short, instead of silently switching the feature off", () => {
    stubEnv({ SUPABASE_JWT_SECRET: "short", INTERNAL_API_SECRET: "short" });
    expect(() => getSupabaseJwtSecret()).toThrow(ConfigError);
    expect(() => getInternalApiSecret()).toThrow(ConfigError);
  });

  it("name their variable in the error, never its value", () => {
    stubEnv({ SUPABASE_JWT_SECRET: "jwt-too-short", INTERNAL_API_SECRET: "api-too-short" });
    const jwt = configErrorMessage(getSupabaseJwtSecret);
    const internal = configErrorMessage(getInternalApiSecret);
    expect(jwt).toContain("SUPABASE_JWT_SECRET: must be at least 32 characters");
    expect(internal).toContain("INTERNAL_API_SECRET: must be at least 16 characters");
    expect(jwt).not.toContain("jwt-too-short");
    expect(internal).not.toContain("api-too-short");
  });
});

describe("error messages", () => {
  it("name the environment variable to fix, not the schema field, and never echo a value", () => {
    stubEnv({ AUTH_SECRET: "", OWNER_PIN: "12a4", STAFF_PIN: "9876" });
    const message = configErrorMessage(getAuthEnv);
    expect(message).toBe("[auth] invalid or missing environment variables — AUTH_SECRET: missing; OWNER_PIN: must be exactly 4 digits");
    expect(message).not.toMatch(/authSecret|ownerPin|12a4|9876/);
  });

  it("say which PIN clashes", () => {
    stubEnv({ OWNER_PIN: "4321", STAFF_PIN: "4321" });
    const message = configErrorMessage(getAuthEnv);
    expect(message).toBe("[auth] invalid or missing environment variables — STAFF_PIN: must differ from OWNER_PIN");
    expect(message).not.toContain("4321");
  });

  it("treat a blank value as missing", () => {
    stubEnv({ GEMINI_API_KEY: "   " });
    expect(configErrorMessage(assertProductionEnv)).toContain("[gemini] invalid or missing environment variables — GEMINI_API_KEY: missing");
  });
});

describe("assertProductionEnv", () => {
  it("passes with a complete environment", () => {
    expect(() => assertProductionEnv()).not.toThrow();
  });

  it("checks the variables of the selected bot provider", () => {
    stubEnv({ BOT_PROVIDER: "whatsapp" });
    expect(() => assertProductionEnv()).toThrow(/\[twilio\]/);
  });

  it("throws ONE ConfigError listing every problem", () => {
    stubEnv({ SUPABASE_SERVICE_ROLE_KEY: "", GEMINI_API_KEY: "", CRON_SECRET: "short", INTERNAL_API_SECRET: "short" });
    const message = configErrorMessage(assertProductionEnv);
    expect(message.split("\n- ").slice(1)).toEqual([
      "[supabase-service] invalid or missing environment variables — SUPABASE_SERVICE_ROLE_KEY: missing",
      "[cron] invalid or missing environment variables — CRON_SECRET: must be at least 16 characters",
      "[internal-api] invalid environment variable — INTERNAL_API_SECRET: must be at least 16 characters",
      "[gemini] invalid or missing environment variables — GEMINI_API_KEY: missing",
    ]);
  });
});

describe("the PINs printed in the public demo's guide", () => {
  it.each([
    ["OWNER_PIN", "1234"],
    ["OWNER_PIN", "5678"],
    ["STAFF_PIN", "1234"],
    ["STAFF_PIN", "5678"],
  ])("keep a real shop from starting with %s=%s, and the message says what to change", (name, pin) => {
    vi.stubEnv("NODE_ENV", "production");
    stubEnv({ [name]: pin });
    const message = configErrorMessage(assertProductionEnv);
    expect(message).toContain(name);
    expect(message).toMatch(/public demo.*choose another PIN/);
    expect(() => getAuthEnv()).toThrow(ConfigError); // and nobody signs in with it either
  });

  it("go on working in development and in tests", () => {
    for (const mode of ["development", "test"] as const) {
      vi.stubEnv("NODE_ENV", mode);
      stubEnv({ OWNER_PIN: "1234", STAFF_PIN: "5678" });
      expect(getAuthEnv()).toMatchObject({ ownerPin: "1234", staffPin: "5678" });
    }
  });
});
