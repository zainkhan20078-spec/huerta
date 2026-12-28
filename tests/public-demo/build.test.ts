import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getGeminiEnv, getInternalApiSecret, getSupabaseJwtSecret, getSupabaseServiceEnv, getTelegramEnv, getTwilioEnv } from "@/lib/env";
import { lockDown } from "@/lib/public-demo/lockdown";
import { SHOP_VARIABLES } from "@/lib/public-demo/shop-variables.mjs";
import { decideBuild } from "../../scripts/build-public-demo.mjs";

/** The two locks between the public demo and a real shop: what is built, and what a running demo can know. */

afterEach(() => vi.unstubAllEnvs());

it("knows every variable a real shop can have", () => {
  const documented = [...readFileSync(".env.example", "utf8").matchAll(/^([A-Z_]+)=/gm)].map((match) => match[1]);
  expect(SHOP_VARIABLES).toEqual(documented);
});

describe("the flag", () => {
  /** What next.config.ts writes into the code in place of process.env.X. */
  async function writtenIntoTheCode(flag: string | undefined) {
    vi.resetModules();
    vi.stubEnv("PUBLIC_DEMO", flag);
    return (await import("../../next.config")).default.env;
  }

  it("is decided by the build: a shop that is started with it by mistake is still a shop", async () => {
    // scripts/check-build.mjs checks in the built files that nothing asks for it any more.
    for (const flag of [undefined, "", "0", "off"]) expect(await writtenIntoTheCode(flag)).toEqual({ PUBLIC_DEMO: "" });
  });
});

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

describe("a demo server that finds a shop's variables", () => {
  it("forgets them all before the first request", () => {
    vi.stubEnv("PUBLIC_DEMO", "1");
    for (const name of SHOP_VARIABLES) vi.stubEnv(name, "https://a-real-shop.example/0123456789abcdef0123456789abcdef");
    expect(getSupabaseServiceEnv()).toBeTruthy();
    lockDown();
    expect(SHOP_VARIABLES.filter((name) => process.env[name] !== undefined)).toEqual([]);
    expect(process.env.PUBLIC_DEMO).toBe("1");
    for (const read of [getSupabaseServiceEnv, getGeminiEnv, getTelegramEnv, getTwilioEnv]) expect(read).toThrow("missing");
    expect([getSupabaseJwtSecret(), getInternalApiSecret()]).toEqual([null, null]);
  });
});
