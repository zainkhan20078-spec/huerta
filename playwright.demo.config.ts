import path from "node:path";
import { defineConfig } from "@playwright/test";
import { SPANISH_TABLET, suiteBrowser } from "./e2e/browser";
import { nightShiftMs, shiftClock } from "./e2e/support/clock";
import { DEMO_SERVERS, SHOP_KEYS } from "./e2e/public-demo/servers";

/**
 * The public demo as it is hosted (docs/PUBLIC_DEMO.md): its production build, running from
 * nothing but the files the build packed, as two servers that share nothing. Build it first:
 *   PUBLIC_DEMO=1 npm run build
 */
const ci = Boolean(process.env.CI);
const browser = suiteBrowser(ci);

// At night the suite happens at midday, as the shop's does (playwright.config.ts).
process.env.E2E_CLOCK_MS ??= String(nightShiftMs(new Date()));
const clockMs = Number(process.env.E2E_CLOCK_MS);
shiftClock(clockMs);
const clock: Record<string, string> = clockMs === 0 ? {} : { E2E_CLOCK_MS: String(clockMs), NODE_OPTIONS: `--require "${path.resolve("e2e/support/clock.js").replaceAll("\\", "/")}"` };

export default defineConfig({
  testDir: "e2e/public-demo",
  outputDir: "test-results/public-demo",
  fullyParallel: false,
  workers: 1,
  forbidOnly: ci,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: DEMO_SERVERS[0].url, ...SPANISH_TABLET },
  projects: [{ name: browser.name, use: browser.use }],
  webServer: DEMO_SERVERS.map((server) => ({
    command: `node scripts/serve-public-demo.mjs ${server.port}`,
    // A static file: the first page a test opens is the server's first.
    url: `${server.url}/demo/products/naranja.webp`,
    env: { ...SHOP_KEYS, ...clock },
    reuseExistingServer: false,
    timeout: 60_000,
  })),
});
