import path from "node:path";
import { defineConfig } from "@playwright/test";
import { SPANISH_TABLET, suiteBrowser } from "./e2e/browser";
import { nightShiftMs, shiftClock } from "./e2e/support/clock";
import { e2eEnv } from "./e2e/env";

/**
 * End-to-end suite against the demo backend (docs/DEMO.md): the real till and owner screens,
 * the real routes and a real Postgres (PGlite).
 *
 * Next 16 allows one `next dev` per project folder (.next/dev/lock), so on a laptop the suite
 * reuses the demo server that is already running (`npm run dev:demo`), or starts it. Its data
 * is whatever is there: every spec reads the state before it acts and asserts the change.
 * CI starts its own server on a throwaway DEMO_DATA_DIR (.github/workflows/e2e.yml).
 *
 * One worker: the specs share one database and one server.
 */
const env = e2eEnv();

const browser = suiteBrowser(env.ci);

// The runner decides once; its workers and the server get the same number (e2e/support/clock.js).
process.env.E2E_CLOCK_MS ??= String(nightShiftMs(new Date()));
const clockMs = Number(process.env.E2E_CLOCK_MS);
shiftClock(clockMs);

export default defineConfig({
  testDir: "e2e",
  testIgnore: "public-demo/**", // the hosted demo has its own (playwright.demo.config.ts)
  fullyParallel: false,
  workers: 1,
  forbidOnly: env.ci,
  retries: env.ci ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: env.ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: env.baseURL,
    ...SPANISH_TABLET,
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: browser.use },
    { name: browser.name, dependencies: ["setup"], use: browser.use },
  ],
  webServer: {
    command: `npx next dev --port ${env.port}`,
    // Ready when the app answers and its database is up (the demo database is built on first use).
    url: `${env.baseURL}/api/health`,
    // At night the server needs the suite's clock, so one that is already running cannot serve.
    reuseExistingServer: !env.ci && clockMs === 0,
    env: clockMs === 0 ? {} : { E2E_CLOCK_MS: String(clockMs), NODE_OPTIONS: `--require "${path.resolve("e2e/support/clock.js").replaceAll("\\", "/")}"` },
    timeout: 180_000,
  },
});
