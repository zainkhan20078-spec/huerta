import { devices, type PlaywrightTestConfig } from "@playwright/test";

/**
 * The browser of both suites (playwright.config.ts, playwright.demo.config.ts).
 *
 * Edge draws in software, without its GPU process. That process lists the graphics adapters before
 * the first frame, and on a laptop whose NVIDIA driver has stopped answering the call blocks for
 * minutes (`nvidia-smi` hangs as well). With no frames, a click waits for ever for its button to be
 * "stable" (the PIN screen comes first) and React never swaps "Cargando…" for the page. Both flags
 * are needed: with one of them the GPU process still starts and still lists the adapters.
 */
const SOFTWARE_DRAWING = { args: ["--disable-gpu", "--disable-software-rasterizer"] };

/** Bundled Chromium in CI; the Microsoft Edge already installed on a Windows laptop. */
export function suiteBrowser(ci: boolean): { name: string; use: PlaywrightTestConfig["use"] } {
  const browser = ci
    ? { name: "chromium", device: devices["Desktop Chrome"] }
    : { name: "edge", device: { ...devices["Desktop Edge"], channel: "msedge", launchOptions: SOFTWARE_DRAWING } };
  // The device sets a 1280x720 window; the till is designed for 1280x800 tablets.
  return { name: browser.name, use: { ...browser.device, viewport: { width: 1280, height: 800 } } };
}

export const SPANISH_TABLET: PlaywrightTestConfig["use"] = {
  locale: "es-ES",
  timezoneId: "Europe/Madrid",
  trace: "retain-on-failure",
  // The simulated scale then reads a weight at once (its movement is unit-tested).
  contextOptions: { reducedMotion: "reduce" },
};
