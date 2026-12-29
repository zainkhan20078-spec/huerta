import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * next.config.ts and vercel.json: the security headers every response carries, and the
 * Vercel settings the deployment docs rely on (docs/DEPLOYMENT.md). And what the one required
 * check on main waits for (docs/SETUP.md).
 */

const ROOT = path.resolve(__dirname, "../..");
const CSP_HEADER = "Content-Security-Policy-Report-Only";

async function loadConfig(env: Record<string, string | undefined>): Promise<NextConfig> {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const mod: { default: NextConfig } = await import("../../next.config");
  return mod.default;
}

/** The headers next.config.ts sends on a page, as name -> value. */
async function pageHeaders(config: NextConfig): Promise<Record<string, string>> {
  const rules = (await config.headers?.()) ?? [];
  const rule = rules.find((r) => r.source === "/:path*");
  return Object.fromEntries((rule?.headers ?? []).map((h) => [h.key, h.value]));
}

async function csp(env: Record<string, string | undefined>): Promise<string[]> {
  const headers = await pageHeaders(await loadConfig({ DEMO_MODE: undefined, ...env }));
  return (headers[CSP_HEADER] ?? "").split("; ");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("next.config.ts security headers", () => {
  it("allow only this origin and the deployment's Supabase project (https + Realtime wss)", async () => {
    expect(await csp({ NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://abc123.supabase.co" })).toEqual([
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data: https://abc123.supabase.co",
      "connect-src 'self' https://abc123.supabase.co wss://abc123.supabase.co",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ]);
  });

  it("add 'unsafe-eval' in development only (React's dev error stacks)", async () => {
    const dev = await csp({ NODE_ENV: "development", NEXT_PUBLIC_SUPABASE_URL: "http://localhost:3100/api/demo-supabase" });
    expect(dev).toContain("script-src 'self' 'unsafe-inline' 'unsafe-eval'");
    expect(dev).toContain("connect-src 'self' http://localhost:3100 ws://localhost:3100");
  });

  it("name no Supabase host when the URL is missing (the CI build)", async () => {
    const policy = await csp({ NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: undefined });
    expect(policy).toContain("img-src 'self' blob: data:");
    expect(policy).toContain("connect-src 'self'");
  });

  it("keep the anti-framing and sniffing headers", async () => {
    const headers = await pageHeaders(await loadConfig({ NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: undefined }));
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
  });
});

describe("request bodies", () => {
  it("keep Next's default proxy body limit: the largest accepted upload is 4 MiB + 256 KiB", async () => {
    const config = await loadConfig({ NEXT_PUBLIC_SUPABASE_URL: undefined });
    expect(config.experimental).not.toHaveProperty("proxyClientMaxBodySize");
  });
});

const VercelJsonSchema = z.object({
  regions: z.array(z.string()),
  crons: z.array(z.object({ path: z.string(), schedule: z.string() })),
});

describe("vercel.json", () => {
  const vercel = VercelJsonSchema.parse(JSON.parse(readFileSync(path.join(ROOT, "vercel.json"), "utf8")));

  it("runs the functions in Frankfurt, next to the EU database", () => {
    expect(vercel.regions).toEqual(["fra1"]);
  });

  it("schedules only routes that exist", () => {
    for (const cron of vercel.crons) {
      const file = path.join(ROOT, "src/app", new URL(cron.path, "https://x").pathname, "route.ts");
      expect(existsSync(file), cron.path).toBe(true);
    }
  });
});

describe(".github/workflows/ci.yml", () => {
  const jobs = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8").replaceAll("\r\n", "\n").split(/^ {2}(?=[a-z-]+:\n)/m);
  const job = (id: string) => jobs.find((j) => j.startsWith(`${id}:\n`)) ?? "";

  it("keeps main closed while the locks of the stock ledger are red: a check that is skipped would count as passed", () => {
    expect(job("check")).toMatch(/^ {4}needs: \[gate, locking\]$/m);
    expect(job("check")).toMatch(/^ {4}if: \$\{\{ always\(\) \}\}$/m);
    expect(job("check")).toContain('test "$RESULTS" = "success success"');
    expect(job("gate")).toContain("run: npm run check");
    expect(job("locking")).toMatch(/run: npm run test:pg\n[\s\S]*REQUIRE_TEST_DATABASE: "1"/);
  });
});
