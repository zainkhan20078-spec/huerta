import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import { nextPost, productButton, serverStock, showAllProducts, ticket, weighAndTap } from "../support/till";
import { DEMO_SERVERS } from "./servers";

/**
 * A server that has just started builds its shop for some seconds, on the only thread it answers with.
 * It must go on answering what needs no shop: else Vercel sends the visitor's next request to another
 * cold server, which builds again. This spec starts a server of its own, so that it is new.
 */

const PORT = DEMO_SERVERS[1].port + 5;
const URL_OF = `http://localhost:${PORT}`;
/** Some 0.3 s on a quiet computer. That the answer comes before the build ends is the proof; this catches a long step. */
const ANSWERED_MS = 1_000;

let server: ChildProcess;
let log = "";
const built = () => log.match(/"event":"public_demo\.shop_opened"/g)?.length ?? 0;

test.beforeAll(async () => {
  const clock = Number(process.env.E2E_CLOCK_MS ?? 0) === 0 ? {} : { NODE_OPTIONS: `--require "${path.resolve("e2e/support/clock.js").replaceAll("\\", "/")}"` };
  server = spawn(process.execPath, [path.resolve(".next/standalone/server.js")], { env: { ...process.env, ...clock, PORT: String(PORT), HOSTNAME: "localhost" }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [server.stdout, server.stderr]) stream?.on("data", (data) => (log += String(data)));
  // A static file: it starts no build.
  await expect.poll(() => fetch(`${URL_OF}/demo/products/naranja.webp`).then((r) => r.status, () => 0), { timeout: 60_000 }).toBe(200);
});

test.afterAll(() => {
  server.kill();
});

/** Presses the demo's PIN; how long the check took, and whether the shop was still being built when it was answered. */
async function sendPin(page: Page): Promise<{ ms: number; whileBuilding: boolean }> {
  const answered = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/login", { timeout: 45_000 });
  const asked = Date.now();
  await page.getByRole("button", { name: "Entrar con el PIN 5678" }).click();
  expect((await answered).status()).toBe(200);
  return { ms: Date.now() - asked, whileBuilding: built() === 0 };
}

test("while a server builds its shop it answers the PIN screen and the PIN, and two who come then share one shop, each with their own changes", async ({ browser }) => {
  const [first, second] = await Promise.all([browser.newContext({ baseURL: URL_OF }), browser.newContext({ baseURL: URL_OF })]);
  const [one, two] = await Promise.all([first.newPage(), second.newPage()]);

  // The first PIN screen of a new server: the build starts once it is sent.
  await one.goto("/login?next=/pos/1");
  const pin = await sendPin(one);
  const asked = Date.now();
  await two.goto("/login?next=/pos/1", { waitUntil: "commit" });
  await expect(two.getByRole("button", { name: "Entrar con el PIN 5678" })).toBeVisible();
  const screen = { ms: Date.now() - asked, whileBuilding: built() === 0 };
  await sendPin(two);
  console.log(`while building: the PIN answered in ${pin.ms} ms, the PIN screen in ${screen.ms} ms`);
  expect(pin.whileBuilding, "the PIN was answered before the build ended").toBe(true);
  expect(screen.whileBuilding, "the PIN screen was answered before the build ended").toBe(true);
  expect(pin.ms).toBeLessThan(ANSWERED_MS);
  expect(screen.ms).toBeLessThan(ANSWERED_MS);

  for (const page of [one, two]) {
    await showAllProducts(page);
    await expect(productButton(page, "Naranja")).toBeVisible({ timeout: 45_000 });
  }
  expect(built(), "one shop for both").toBe(1);

  const before = await serverStock(one, 1, "Naranja");
  expect(await serverStock(two, 1, "Naranja")).toBe(before);
  await weighAndTap(one, "Naranja", 500);
  await expect(ticket(one).getByRole("listitem")).toHaveCount(1);
  const sold = nextPost(one, "/api/pos/sales");
  await ticket(one).getByRole("button", { name: "Cobrar" }).click();
  expect((await sold).status()).toBe(200);
  expect(await serverStock(one, 1, "Naranja")).toBeLessThan(before);
  expect(await serverStock(two, 1, "Naranja")).toBe(before);
  expect(built()).toBe(1);

  await Promise.all([first.close(), second.close()]);
});
