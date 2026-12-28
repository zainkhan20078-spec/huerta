import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/** Browser sessions of the load simulation. Started by run.mjs, which also owns the server and the PINs. */
export default defineConfig({
  testDir: ".",
  testMatch: /screens\.spec\.ts/,
  outputDir: process.env.LOAD_OUT ?? path.join(tmpdir(), "huerta-load-playwright"),
  fullyParallel: true,
  workers: 5,
  timeout: 180_000,
  expect: { timeout: 45_000 },
  reporter: "list",
  use: {
    ...devices["Desktop Edge"],
    channel: "msedge",
    viewport: { width: 1280, height: 800 },
    baseURL: process.env.LOAD_BASE_URL ?? "http://localhost:3200",
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
  },
});
