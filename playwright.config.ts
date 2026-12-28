import { defineConfig, devices } from "@playwright/test";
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

/**
 * Edge draws in software, without its GPU process. That process lists the graphics adapters before
 * the first frame, and on a laptop whose NVIDIA driver has stopped answering the call blocks for
 * minutes (`nvidia-smi` hangs as well). With no frames, a click waits for ever for its button to be
 * "stable" (the PIN screen comes first) and React never swaps "Cargando…" for the page. Both flags
 * are needed: with one of them the GPU process still starts and still lists the adapters.
 */
const SOFTWARE_DRAWING = { args: ["--disable-gpu", "--disable-software-rasterizer"] };

/** Bundled Chromium in CI; the Microsoft Edge already installed on a Windows laptop. */
const browser = env.ci
  ? { name: "chromium", device: devices["Desktop Chrome"] }
  : { name: "edge", device: { ...devices["Desktop Edge"], channel: "msedge", launchOptions: SOFTWARE_DRAWING } };
// The device sets a 1280x720 window; the till is designed for 1280x800 tablets.
const browserUse = { ...browser.device, viewport: { width: 1280, height: 800 } };

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: env.ci,
  retries: env.ci ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: env.ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: env.baseURL,
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    trace: "retain-on-failure",
    // The simulated scale then reads a weight at once (its movement is unit-tested).
    contextOptions: { reducedMotion: "reduce" },
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: browserUse },
    { name: browser.name, dependencies: ["setup"], use: browserUse },
  ],
  webServer: {
    command: `npx next dev --port ${env.port}`,
    // Ready when the app answers and its database is up (the demo database is built on first use).
    url: `${env.baseURL}/api/health`,
    reuseExistingServer: !env.ci,
    timeout: 180_000,
  },
});
