import { afterEach, describe, expect, it, vi } from "vitest";
import { getGeminiEnv, getInternalApiSecret, getSupabaseJwtSecret, getSupabaseServiceEnv, getTelegramEnv } from "@/lib/env";
import { lockDown } from "@/lib/public-demo/lockdown";
import { decideBuild, SHOP_VARIABLES } from "../../scripts/build-public-demo.mjs";

/** The two locks between the public demo and a real shop: what is built, and what a running demo can know. */

afterEach(() => vi.unstubAllEnvs());

describe("npm run build", () => {
  it.each([undefined, "", "0", "false", "off"])("builds a shop with PUBLIC_DEMO=%j, whatever else is set", (flag) => {
    expect(decideBuild({ PUBLIC_DEMO: flag, SUPABASE_SERVICE_ROLE_KEY: "x", GEMINI_API_KEY: "y" })).toEqual({ kind: "shop" });
  });

  it("builds the demo with PUBLIC_DEMO=1 and nothing of a shop", () => {
    expect(decideBuild({ PUBLIC_DEMO: "1", VERCEL: "1", NODE_ENV: "production", OWNER_PIN: " " })).toEqual({ kind: "demo" });
  });

  it.each(["yes", "true", "2", "Si"])("stops on the mistyped flag %j", (flag) => {
    expect(decideBuild({ PUBLIC_DEMO: flag })).toMatchObject({ kind: "refused", message: expect.stringContaining("exactly 1") });
  });

  it.each(SHOP_VARIABLES)("stops beside a shop's %s, says which one and never its value", (name) => {
    const decision = decideBuild({ PUBLIC_DEMO: "1", [name]: "real-value" });
    expect(decision).toMatchObject({ kind: "refused", message: expect.stringContaining(name) });
    expect(JSON.stringify(decision)).not.toContain("real-value");
  });
});

describe("a demo server that finds a shop's keys", () => {
  it("forgets them all before the first request", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    const real = {
      NEXT_PUBLIC_SUPABASE_URL: "https://shop.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
      SUPABASE_SERVICE_ROLE_KEY: "service",
      SUPABASE_JWT_SECRET: "a-jwt-secret-of-at-least-32-characters",
      GEMINI_API_KEY: "gemini",
      TELEGRAM_BOT_TOKEN: "bot",
      TELEGRAM_OWNER_CHAT_ID: "1",
      TELEGRAM_WEBHOOK_SECRET: "webhook-secret-0001",
      TWILIO_AUTH_TOKEN: "twilio",
      OWNER_WHATSAPP_TO: "whatsapp:+34600000000",
      AUTH_SECRET: "shop",
      CRON_SECRET: "shop",
      INTERNAL_API_SECRET: "internal-secret-0001",
      OWNER_PIN: "9999",
      STAFF_PIN: "8888",
    };
    for (const [name, value] of Object.entries(real)) vi.stubEnv(name, value);
    lockDown();
    expect(Object.keys(real).filter((name) => process.env[name] !== undefined)).toEqual([]);
    expect(process.env.PUBLIC_DEMO).toBe("1");
    expect(() => getSupabaseServiceEnv()).toThrow("missing");
    expect(() => getGeminiEnv()).toThrow("missing");
    expect(() => getTelegramEnv()).toThrow("missing");
    expect([getSupabaseJwtSecret(), getInternalApiSecret()]).toEqual([null, null]);
  });
});
