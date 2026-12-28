import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getGeminiEnv, getInternalApiSecret, getSupabaseJwtSecret, getSupabaseServiceEnv, getTelegramEnv, getTwilioEnv } from "@/lib/env";
import { lockDown } from "@/lib/public-demo/lockdown";
import { LINK_PREVIEW } from "@/lib/public-demo/preview";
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
    // The secret of a demo build, which the first half of `npm run build` leaves there.
    const folder = mkdtempSync(path.join(tmpdir(), "huerta-flag-"));
    mkdirSync(path.join(folder, ".public-demo"));
    writeFileSync(path.join(folder, ".public-demo/secret"), "the secret of this build");
    vi.spyOn(process, "cwd").mockReturnValue(folder);
    vi.resetModules();
    vi.stubEnv("PUBLIC_DEMO", flag);
    try {
      return (await import("../../next.config")).default.env;
    } finally {
      vi.restoreAllMocks();
      rmSync(folder, { recursive: true, force: true });
    }
  }

  const YES = ["1", " 1", "1 ", "1\n", "\t1", "true", "TRUE", "yes", "on", "sí"];
  const NO = [undefined, "", " ", "0", "false", "No", "off "];
  const UNCLEAR = ["2", "10", "yess", "maybe", '"1"', "demo", "1 1"];

  it.each(YES)("%j is the demo, for both halves of the build", async (flag) => {
    expect(decideBuild({ PUBLIC_DEMO: flag })).toEqual({ kind: "demo" });
    expect(await writtenIntoTheCode(flag)).toMatchObject({ PUBLIC_DEMO: "1", NEXT_PUBLIC_SUPABASE_URL: "" });
  });

  it.each(NO)("%j is a real shop, for both halves of the build", async (flag) => {
    expect(decideBuild({ PUBLIC_DEMO: flag })).toEqual({ kind: "shop" });
    expect(await writtenIntoTheCode(flag)).toEqual({ PUBLIC_DEMO: "" });
  });

  it.each(UNCLEAR)("%j stops both halves of the build, and says what to write", async (flag) => {
    expect(decideBuild({ PUBLIC_DEMO: flag })).toMatchObject({ kind: "refused", message: expect.stringMatching(/PUBLIC_DEMO[\s\S]*1[\s\S]*delete/) });
    await expect(writtenIntoTheCode(flag)).rejects.toThrow(/PUBLIC_DEMO[\s\S]*1[\s\S]*delete/);
  });

});

describe("npm run build", () => {
  it.each([undefined, "", "0", "false", "off"])("builds a shop with PUBLIC_DEMO=%j, whatever else is set", (flag) => {
    expect(decideBuild({ PUBLIC_DEMO: flag, SUPABASE_SERVICE_ROLE_KEY: "x", GEMINI_API_KEY: "y" })).toEqual({ kind: "shop" });
  });

  it("builds the demo with PUBLIC_DEMO=1 and nothing of a shop", () => {
    expect(decideBuild({ PUBLIC_DEMO: "1", VERCEL: "1", NODE_ENV: "production", OWNER_PIN: " " })).toEqual({ kind: "demo" });
  });

  it.each(SHOP_VARIABLES)("stops beside a shop's %s, says which one and never its value", (name) => {
    const decision = decideBuild({ PUBLIC_DEMO: "1", [name]: "real-value" });
    expect(decision).toMatchObject({ kind: "refused", message: expect.stringContaining(name) });
    expect(JSON.stringify(decision)).not.toContain("real-value");
  });
});

describe("a link to the demo", () => {
  it("shows a picture and says in English and Spanish what it is, without naming a site", () => {
    const { openGraph, twitter, description } = LINK_PREVIEW;
    expect(openGraph).toMatchObject({ title: expect.stringMatching(/till.*caja/i), description: expect.stringMatching(/invented data.*datos inventados/i) });
    expect(twitter).toMatchObject({ card: "summary_large_image" });
    expect(description).toMatch(/fruterías.*fruit shops/);
    // Next adds the address of the site it runs on (VERCEL_PROJECT_PRODUCTION_URL).
    expect(JSON.stringify({ openGraph, twitter })).not.toMatch(/https?:|vercel|localhost/);
    const [picture] = (openGraph as { images: { url: string; width: number; height: number }[] }).images;
    const jpeg = readFileSync(path.join("public", picture.url));
    let at = 2;
    while (jpeg[at + 1] < 0xc0 || jpeg[at + 1] > 0xc3) at += 2 + jpeg.readUInt16BE(at + 2);
    expect([jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)]).toEqual([1200, 630]);
    expect([picture.width, picture.height]).toEqual([1200, 630]);
    expect(jpeg.length).toBeLessThan(300_000); // WhatsApp drops large ones
  });
});

describe("the PINs in the demo's guide", () => {
  it.each(["OWNER_PIN", "STAFF_PIN"])("stop the hosted build of a real shop that uses one as %s, and say what to change", (name) => {
    for (const pin of ["1234", "5678", " 1234 "]) {
      const decision = decideBuild({ VERCEL: "1", OWNER_PIN: "2468", STAFF_PIN: "1357", [name]: pin });
      expect(decision).toMatchObject({ kind: "refused", message: expect.stringMatching(new RegExp(`${name}[\\s\\S]*another PIN`)) });
    }
    expect(decideBuild({ VERCEL: "1", OWNER_PIN: "2468", STAFF_PIN: "1357" })).toEqual({ kind: "shop" });
  });

  it("do not stop a build on a developer's own computer", () => {
    expect(decideBuild({ OWNER_PIN: "1234", STAFF_PIN: "5678" })).toEqual({ kind: "shop" });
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
