import { loadEnvConfig } from "@next/env";
import { z } from "zod";

/**
 * What the suite needs to know, read from the same place as the demo server it drives:
 * the job's environment in CI (.github/workflows/e2e.yml), .env.local on a laptop
 * (docs/DEMO.md). loadEnvConfig never overwrites a variable that is already set.
 */

const Pin = z.string().regex(/^\d{4}$/, "must be 4 digits");

/**
 * The demo backend runs inside the app, so its URL also names the app's origin. The suite
 * records sales and moves stock: it refuses anything but the local demo backend.
 */
const DemoBackendApp = z.url().transform((raw, ctx) => {
  const url = new URL(raw);
  if (url.protocol !== "http:" || url.hostname !== "localhost" || url.port === "" || url.pathname !== "/api/demo-supabase") {
    ctx.addIssue({ code: "custom", message: "must be http://localhost:<port>/api/demo-supabase (the local demo backend)" });
    return z.NEVER;
  }
  return { origin: url.origin, port: Number(url.port) };
});

const E2eEnvSchema = z
  .object({
    DEMO_MODE: z.literal("1", "must be 1 (docs/DEMO.md)"),
    NEXT_PUBLIC_SUPABASE_URL: DemoBackendApp,
    OWNER_PIN: Pin,
    STAFF_PIN: Pin,
    CRON_SECRET: z.string().min(16, "must be at least 16 characters"),
  })
  .refine((env) => env.OWNER_PIN !== env.STAFF_PIN, { message: "must differ from OWNER_PIN", path: ["STAFF_PIN"] });

export interface E2eEnv {
  /** The demo app, e.g. http://localhost:3100. */
  baseURL: string;
  port: number;
  ownerPin: string;
  staffPin: string;
  cronSecret: string;
  /** Set by GitHub Actions: CI starts its own server on a throwaway database. */
  ci: boolean;
}

const QUIET_LOG = { info: () => {}, error: (...args: unknown[]) => console.error(...args) };

export function e2eEnv(): E2eEnv {
  loadEnvConfig(process.cwd(), true, QUIET_LOG);
  const parsed = E2eEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    // Names and rules only: never print the values (PINs, secrets).
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ");
    throw new Error(`e2e environment: ${problems}. Set it in .env.local (docs/DEMO.md) or in the CI job.`);
  }
  const env = parsed.data;
  const app = env.NEXT_PUBLIC_SUPABASE_URL;
  return {
    baseURL: app.origin,
    port: app.port,
    ownerPin: env.OWNER_PIN,
    staffPin: env.STAFF_PIN,
    cronSecret: env.CRON_SECRET,
    ci: Boolean(process.env.CI),
  };
}
