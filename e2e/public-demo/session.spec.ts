import { readFileSync } from "node:fs";
import { get } from "node:http";
import type { Locator, Page } from "@playwright/test";
import { addDays, madridToday } from "@/lib/time";
import { expect, test } from "../support/fixtures";
import { enterPin } from "../support/login";
import { openUnloading } from "../support/owner";
import { nextPost, productButton, serverStock, showAllProducts, ticket, weighAndTap } from "../support/till";
import { DEMO_SERVERS, keptOnDisk, problemsLogged, SHOP_KEYS } from "./servers";

/**
 * A stranger tries the public demo. Two servers answer, as on a serverless platform: whatever
 * the visitor changes through one, the other must show as well, and nobody else may see it.
 */

const [, OTHER_SERVER] = DEMO_SERVERS;

/** What a visitor who opens the developer tools reads. Zod's question whether it may compile is no problem (e2e/support/fixtures.ts). */
function complaintsOf(page: Page): string[] {
  const complaints: string[] = [];
  page.on("console", (message) => {
    if (["warning", "error"].includes(message.type()) && !message.text().includes("'unsafe-eval'")) complaints.push(message.text());
  });
  return complaints;
}

async function openTill(page: Page, shop: number): Promise<void> {
  await page.goto(`/login?next=/pos/${shop}`);
  await page.getByRole("button", { name: "Entrar con el PIN 5678" }).click();
  await showAllProducts(page);
  // A server makes its shop with the first sign-in, which on a busy machine takes long. How long the shop itself takes is
  // asserted apart (the first test), so that waiting here hides nothing.
  await expect(productButton(page, "Naranja")).toBeVisible({ timeout: 45_000 });
}

async function openOwnersArea(page: Page, within?: number): Promise<void> {
  await page.goto("/login?next=/admin");
  await enterPin(page, "1234");
  await expect(page.getByRole("heading", { name: /^Traspasos pendientes/ })).toBeVisible({ timeout: within });
}

/** The last day of trade before today adds up (today has no sales until the shops open; two holidays may come together). */
async function closeLastDay(page: Page): Promise<void> {
  const balanced = page.getByText(/cuadra.* según lo registrado/i);
  for (let back = 1; back <= 3; back++) {
    await page.goto(`/admin/cierre?dia=${addDays(madridToday(), -back)}`);
    await expect(page.getByRole("heading", { name: /^Cierre del / })).toBeVisible();
    if (await balanced.isVisible()) return;
  }
  await expect(balanced).toBeVisible();
}

/** Presses "Empezar de nuevo" on the launcher; returns the question. */
async function askToRestart(page: Page): Promise<Locator> {
  await page.goto("/");
  const key = page.getByRole("button", { name: /^Empezar de nuevo/ });
  expect((await key.boundingBox())!.height, "touch target").toBeGreaterThanOrEqual(64);
  await key.click();
  const question = page.getByRole("dialog", { name: "¿Empezar de nuevo?" });
  await expect(question).toContainText("Se olvidará todo lo que has cambiado");
  await expect(question).toContainText("Everything you changed in this demo will be forgotten.");
  return question;
}

const pendingTransfers = (page: Page) => page.getByRole("button", { name: /^Aprobar/ });

test("the first screen of a server that has just started says it is a demo, and leads to a till", async ({ page }) => {
  const complaints = complaintsOf(page);
  const asked = Date.now();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "¿Dónde trabajas hoy?" })).toBeVisible();
  const first = Date.now() - asked;
  await expect(page.getByLabel("Aviso de demostración")).toContainText("datos inventados");
  await openTill(page, 1);
  console.log(`first screen after ${first} ms, till after ${Date.now() - asked} ms`);
  // What the visitor waits for on a server that has just started, by the server's own measure: 1,5 s on a laptop.
  const opened = [...readFileSync(DEMO_SERVERS[0].log, "utf8").matchAll(/"event":"public_demo\.shop_opened","ms":(\d+)/g)].map((m) => Number(m[1]));
  expect(opened.length, "the server made its shop").toBeGreaterThan(0);
  expect(opened[0], "ms to make the shop").toBeLessThan(10_000);

  for (const screen of ["/admin", "/admin/unloading", "/admin/cierre", "/admin/compra", "/admin/ajustes"]) {
    await page.goto(`/login?next=${screen}`);
    await enterPin(page, "1234");
    await expect(page).toHaveURL(new RegExp(`${screen}$`));
    await expect(page.getByRole("main").getByRole("heading").first()).toBeVisible();
  }
  expect(complaints).toEqual([]);
});

test("the sign-in renders the screen it leads to once, and keeps no page from before it", async ({ page }) => {
  // The launcher reads ahead, so the browser holds what the manager's keys answered before anybody had signed in.
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /^Cierre del día/ }).click();
  const signIn = page.getByRole("button", { name: "Entrar con el PIN 1234" });
  await expect(signIn).toBeVisible();
  let asked = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/admin/cierre") asked += 1;
  });
  await signIn.click();
  await expect(page.getByRole("heading", { name: /^Cierre del / })).toBeVisible({ timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  expect(asked, "requests for the screen after the sign-in").toBe(1);
  await page.getByRole("link", { name: "Compra", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Compra para / })).toBeVisible();
});

test("the first screen reads no page ahead, and asks a server to open its shop without saying who asks", async ({ page, context }) => {
  await context.addCookies([{ name: "anything", value: "1", url: DEMO_SERVERS[0].url }]);
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  const warmed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/demo/warm");
  await page.goto("/", { waitUntil: "networkidle" });
  const answer = await warmed;
  expect(answer.status()).toBe(204);
  expect(await answer.request().headerValue("cookie")).toBeNull();
  expect(asked.filter((path) => path === "/login" || path.startsWith("/admin") || path.startsWith("/pos/"))).toEqual([]);
});

test("a slow sign-in says that the demo may be starting, until the next screen is there, and no key moves", async ({ page }) => {
  await page.goto("/login?next=/admin/cierre");
  const said = page.getByRole("status").filter({ hasText: "La demo puede estar arrancando. Unos segundos más." });
  const key = page.getByRole("button", { name: "1", exact: true });
  const before = await key.boundingBox();
  // Both halves are held back: the check of the PIN, then the screen it leads to.
  const held: (() => void)[] = [];
  await page.route(/\/(login|admin\/cierre)(\?|$)/, async (route) => {
    await new Promise<void>((release) => held.push(release));
    await route.continue();
  });
  await page.getByRole("button", { name: "Entrar con el PIN 1234" }).click();
  await expect(said).toContainText("The demo may be starting. A few more seconds.");
  expect(await key.boundingBox()).toEqual(before);
  held.shift()!();
  await expect.poll(() => held.length).toBe(1);
  await expect(said).toBeVisible();
  held.shift()!();
  await expect(page.getByRole("heading", { name: /^Cierre del / })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("La demo puede estar arrancando")).toHaveCount(0);
});

test("a visitor's changes follow them to another server, and no other visitor sees them", async ({ page, context, browser }) => {
  await openTill(page, 1);
  const before = await serverStock(page, 1, "Naranja");
  await weighAndTap(page, "Naranja", 500);
  await expect(ticket(page).getByRole("listitem")).toHaveCount(1);
  const sold = nextPost(page, "/api/pos/sales");
  await ticket(page).getByRole("button", { name: "Cobrar" }).click();
  expect((await sold).status()).toBe(200);
  const after = await serverStock(page, 1, "Naranja");
  expect(after).toBeLessThan(before);

  // The owner approves one of the two requests that wait, and closes the day.
  await openOwnersArea(page);
  await expect(pendingTransfers(page)).toHaveCount(2);
  await pendingTransfers(page).first().click();
  await expect(pendingTransfers(page)).toHaveCount(1);
  await closeLastDay(page);
  await page.goto("/admin/compra");
  await expect(page.getByRole("heading", { name: /^Compra para / })).toBeVisible();

  // "Funciones": no waste in Tienda 1 any more.
  await page.goto("/admin/ajustes");
  const waste = page.getByRole("article", { name: "Merma" }).getByRole("switch", { name: "Tienda 1" });
  await expect(waste).toHaveAttribute("aria-checked", "true");
  await waste.click();
  await page.getByRole("dialog", { name: "¿Apagar «Merma» en Tienda 1?" }).getByRole("button", { name: "Apagar" }).click();
  await expect(waste).toHaveAttribute("aria-checked", "false");

  // The same browser, answered by the server that has seen none of this.
  const elsewhere = await context.newPage();
  await elsewhere.goto(`${OTHER_SERVER.url}/admin`);
  await expect(pendingTransfers(elsewhere)).toHaveCount(1);
  await elsewhere.goto(`${OTHER_SERVER.url}/admin/ajustes`);
  await expect(elsewhere.getByRole("article", { name: "Merma" }).getByRole("switch", { name: "Tienda 1" })).toHaveAttribute("aria-checked", "false");
  expect(((await (await elsewhere.request.get(`${OTHER_SERVER.url}/api/pos/inventory`)).json()) as { inventory: { remaining_grams: number }[] }).inventory.map((row) => row.remaining_grams)).toContain(after);

  const stranger = await (await browser.newContext()).newPage();
  await openTill(stranger, 1);
  expect(await serverStock(stranger, 1, "Naranja")).toBe(before);
  await stranger.context().close();

  // "Empezar de nuevo" asks first, and "Cancelar" changes nothing.
  const question = await askToRestart(page);
  await question.getByRole("button", { name: "Cancelar" }).click();
  await expect(question).toBeHidden();
  await page.goto("/admin");
  await expect(pendingTransfers(page)).toHaveCount(1);

  // Confirmed: the shop as it came.
  await (await askToRestart(page)).getByRole("button", { name: "Empezar de nuevo" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.goto("/admin");
  await expect(pendingTransfers(page)).toHaveCount(2);
});

test("without a way to the server the till is not left: Inicio stays on it and says why", async ({ page, context }) => {
  await openTill(page, 1);
  const home = page.getByRole("link", { name: /^Inicio/ });
  const why = page.getByRole("status").filter({ hasText: "Sin conexión: la caja se queda abierta." });
  await context.setOffline(true);
  await home.click();
  await expect(why).toBeVisible();
  await expect(page).toHaveURL(/\/pos\/1$/);
  // Still the till, and it still sells.
  await weighAndTap(page, "Naranja", 500);
  await expect(ticket(page).getByRole("listitem")).toHaveCount(1);
  await context.setOffline(false);

  // A Wi-Fi with no way out: the browser still says it is online.
  await why.getByRole("button").click();
  await page.route("**/*", (route) => route.abort("internetdisconnected"));
  await home.click();
  await expect(why).toBeVisible();
  await expect(page).toHaveURL(/\/pos\/1$/);
  await page.unroute("**/*");

  await home.click();
  await expect(page.getByRole("heading", { level: 1, name: "¿Dónde trabajas hoy?" })).toBeVisible();
});

test("on a phone the demo says in English that its data is simulated, and the till keeps two full rows of products", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const english = page.getByLabel("Aviso de demostración").getByText("Simulated data");
  await expect(english).toBeInViewport({ ratio: 1 });

  await openTill(page, 1);
  await page.getByRole("radio", { name: "Más vendidos" }).click();
  const ticket = await page.getByRole("radiogroup", { name: "Forma de pago" }).boundingBox();
  const products = await page.getByRole("button", { name: /€\/kg/ }).evaluateAll((keys) => keys.map((key) => key.getBoundingClientRect().bottom));
  expect(products.filter((bottom) => bottom <= ticket!.y).length).toBeGreaterThanOrEqual(4); // two columns
});

test("a photo of crates is read, on a server that has only its packed files", async ({ page }) => {
  await openOwnersArea(page);
  await openUnloading(page);
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Escanear cajas" }).click();
  await (await picker).setFiles("public/demo/products/naranja.webp");
  // The invented answer names a product and its crates; the visitor only has to choose the shop.
  await expect(page.getByRole("dialog", { name: /^(Descarga|¿Qué producto es\?)$/ })).toBeVisible();
});

test("a link to the demo has a title, a text and a picture that opens", async ({ request }) => {
  const html = await (await request.get("/")).text();
  const said = (property: string) => new RegExp(`<meta (?:property|name)="${property}" content="([^"]+)"`).exec(html)?.[1] ?? "";
  expect(said("og:title")).toContain("caja, stock y compra");
  expect(said("og:description")).toContain("Interactive demo with invented data");
  expect(said("twitter:card")).toBe("summary_large_image");
  expect(said("robots")).toContain("noindex");
  const picture = await request.get(new URL(said("og:image")).pathname);
  expect([picture.status(), picture.headers()["content-type"]]).toEqual([200, "image/jpeg"]);
});

test("a real shop's keys open nothing and are used for nothing", async ({ page, request }) => {
  for (const job of ["nightly-report", "morning-forecast"]) {
    for (const secret of [SHOP_KEYS.CRON_SECRET, SHOP_KEYS.INTERNAL_API_SECRET]) {
      expect((await request.get(`/api/cron/${job}?dry_run=1`, { headers: { Authorization: `Bearer ${secret}` } })).status()).toBe(401);
    }
  }
  await page.goto("/login?next=/admin");
  await enterPin(page, SHOP_KEYS.OWNER_PIN);
  await expect(page.getByText("PIN incorrecto.")).toBeVisible();
  // No address of a real project reaches the browser either.
  const policy = (await request.get("/")).headers()["content-security-policy-report-only"];
  expect(policy).toContain("connect-src 'self';");
});

test("visitors who leave a page before it is complete do no harm", async ({ page, context, baseURL }) => {
  await openOwnersArea(page);
  const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  /** Asks for a page and hangs up at its first byte, while the server still has reads to do for it. */
  const leaveEarly = (screen: string) =>
    new Promise<void>((resolve, reject) => {
      get(new URL(screen, baseURL), { headers: { cookie }, agent: false }, (answer) => answer.once("data", () => answer.destroy()).once("close", resolve)).once("error", reject);
    });
  await Promise.all(Array.from({ length: 8 }, () => ["/admin", "/admin/unloading", "/admin/cierre", "/admin/compra"].map(leaveEarly)).flat());
  // The server finishes what was asked for before it answers the next: after the tests above, 32 abandoned pages take 15
  // to 25 s on a desktop computer. That it gets through them matters here, not how soon.
  await openOwnersArea(page, 60_000);
});

test("no server has logged an error or kept anything on disk", () => {
  for (const { log } of DEMO_SERVERS) {
    const lines = readFileSync(log, "utf8").split("\n");
    expect(lines.filter((line) => line.includes("public_demo.started"))).toEqual([expect.stringContaining(`"ignored_variables":${Object.keys(SHOP_KEYS).length}`)]);
    expect(problemsLogged(log)).toEqual([]);
  }
  expect(keptOnDisk()).toEqual([]);
});
