import path from "node:path";
import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { shiftClock } from "./clock";

/**
 * The suite's `test`: every spec imports it from here instead of @playwright/test.
 *  - `page` is an anonymous browser (no cookies).
 *  - `till` is the Shop 1 till, signed in with STAFF_PIN; `owner` is signed in with OWNER_PIN.
 *    Each is its own browser, so a spec can watch the till while the owner acts.
 *  - A Content-Security-Policy violation or an uncaught exception in any of them fails the
 *    test. The policy is Report-Only (next.config.ts), so the browser only logs violations
 *    to the console (docs/OPERATIONS.md §7).
 */

export type Role = "staff" | "owner";

/** Saved by auth.setup.ts before the specs run (gitignored). */
export function authFile(role: Role): string {
  return path.join(__dirname, "..", ".auth", role === "staff" ? "staff-1.json" : "owner.json");
}

function watchPageProblems(context: BrowserContext): () => string[] {
  const problems: string[] = [];
  context.on("console", (message) => {
    const text = message.text();
    // Zod asks the browser once whether it may compile its schemas and goes on without. Only a
    // production page says so: in development 'unsafe-eval' is allowed (next.config.ts).
    if (text.includes("Content Security Policy") && !text.includes("'unsafe-eval' is not an allowed source")) problems.push(text);
  });
  context.on("weberror", (webError) => problems.push(`Uncaught: ${webError.error().message}`));
  return () => problems;
}

const PROBLEMS = "CSP violations and uncaught exceptions";

async function pageAs(browser: Browser, role: Role, use: (page: Page) => Promise<void>): Promise<void> {
  const context = await browser.newContext({ storageState: authFile(role) });
  const problems = watchPageProblems(context);
  await use(await context.newPage());
  await context.close();
  expect(problems(), PROBLEMS).toEqual([]);
}

/** 0 by day; at night what playwright.config.ts moved the server and the runner by (./clock.js). */
const CLOCK_MS = Number(process.env.E2E_CLOCK_MS ?? 0);

export const test = base.extend<{ till: Page; owner: Page }, object>({
  // Every browser context of a spec, its own ones too, reads the same clock as the server.
  browser: [
    async ({ browser }, use) => {
      if (CLOCK_MS !== 0) {
        const plain = browser.newContext.bind(browser);
        browser.newContext = async (options) => {
          const context = await plain(options);
          await context.addInitScript(shiftClock, CLOCK_MS);
          return context;
        };
      }
      await use(browser);
    },
    { scope: "worker" },
  ],
  context: async ({ context }, use) => {
    const problems = watchPageProblems(context);
    await use(context);
    expect(problems(), PROBLEMS).toEqual([]);
  },
  till: async ({ browser }, use) => pageAs(browser, "staff", use),
  owner: async ({ browser }, use) => pageAs(browser, "owner", use),
});

export { expect };
