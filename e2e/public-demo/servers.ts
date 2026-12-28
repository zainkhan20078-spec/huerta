import { existsSync, readFileSync } from "node:fs";

/** The two servers of playwright.demo.config.ts: different ports of localhost, so a browser sends both the same cookies. */
const FIRST_PORT = Number(process.env.DEMO_TEST_PORT ?? 3200);

export const DEMO_SERVERS = [FIRST_PORT, FIRST_PORT + 1].map((port) => ({ port, url: `http://localhost:${port}`, log: `.next/public-demo-${port}.log` }));

/** What a server has complained about so far. */
export const problemsLogged = (log: string): string[] =>
  readFileSync(log, "utf8").split("\n").filter((line) => /"level":"(warn|error)"|\bError\b|failed to/.test(line));

/** Where Next keeps on disk what it renders or fetches while it runs. In CI the folder is read-only; this shows it on any computer. */
export const keptOnDisk = (): string[] => ["server/route-cache", "cache"].filter((folder) => existsSync(`.next/standalone/.next/${folder}`));

/** What a real shop's project holds. The servers get all of it, and must not use any of it. */
export const SHOP_KEYS = {
  NEXT_PUBLIC_SUPABASE_URL: "https://a-real-shop.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "a-real-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "a-real-service-key",
  SUPABASE_JWT_SECRET: "a-real-jwt-secret-of-more-than-32-characters",
  AUTH_SECRET: "a-real-auth-secret-of-more-than-32-characters",
  OWNER_PIN: "9876",
  STAFF_PIN: "9875",
  GEMINI_API_KEY: "a-real-gemini-key",
  TELEGRAM_BOT_TOKEN: "1:a-real-bot",
  TELEGRAM_OWNER_CHAT_ID: "1",
  TELEGRAM_WEBHOOK_SECRET: "a-real-webhook-secret",
  CRON_SECRET: "a-real-cron-secret",
  INTERNAL_API_SECRET: "a-real-internal-secret",
};
