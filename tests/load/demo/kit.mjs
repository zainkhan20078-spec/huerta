// What the browser journeys share: a watched browser, timed steps, and the figures a screen shows.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ROOT } from "./server.mjs";

export const { chromium, expect } = createRequire(path.join(ROOT, "package.json"))("@playwright/test");

export const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
export const LAPTOP = { viewport: { width: 1366, height: 768 } };
export const TABLET = { viewport: { width: 1280, height: 800 }, hasTouch: true };

export const launch = () => chromium.launch({ channel: "msedge", args: ["--disable-gpu", "--disable-software-rasterizer"] });

export function recorder(out) {
  fs.mkdirSync(out, { recursive: true });
  const rec = { out, steps: [], problems: [], checks: [], notes: [] };
  rec.check = (name, pass, detail = "") => {
    rec.checks.push({ name, pass: Boolean(pass), detail });
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  };
  rec.note = (text) => {
    rec.notes.push(text);
    console.log(`NOTE  ${text}`);
  };
  return rec;
}

/** One person with one device. Everything the console or the network complains about is kept. */
export async function person(browser, rec, who, base, device, { ip, ...options } = {}) {
  const context = await browser.newContext({ baseURL: base, locale: "es-ES", timezoneId: "Europe/Madrid", reducedMotion: "reduce", ...device, ...options });
  if (ip) await context.setExtraHTTPHeaders({ "x-forwarded-for": ip });
  const problem = (kind, text) => rec.problems.push({ who, kind, text: String(text).slice(0, 300) });
  context.on("console", (m) => {
    // Zod asks whether it may compile; the policy is report-only (e2e/support/fixtures.ts).
    if (["error", "warning"].includes(m.type()) && !m.text().includes("'unsafe-eval'")) problem(`console.${m.type()}`, `${m.text()} @ ${m.location().url}`);
  });
  context.on("weberror", (e) => problem("uncaught", e.error().message));
  context.on("response", (r) => {
    if (r.status() >= 400) problem(`http ${r.status()}`, `${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  context.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (why !== "net::ERR_ABORTED") problem("request failed", `${r.method()} ${new URL(r.url()).pathname} ${why}`);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  let shot = 0;
  return {
    who,
    context,
    page,
    /** Times what the person waits for: from the action until what they were after is on screen. */
    async step(name, action) {
      const started = performance.now();
      try {
        const value = await action();
        rec.steps.push({ who, name, ms: Math.round(performance.now() - started), ok: true });
        return value;
      } catch (err) {
        rec.steps.push({ who, name, ms: Math.round(performance.now() - started), ok: false });
        await this.shot(`FAILED-${name}`, page);
        throw new Error(`${who} / ${name}: ${err.message.split("\n").slice(0, 4).join(" | ")}`);
      }
    },
    async shot(name, of = page) {
      await of.screenshot({ path: path.join(rec.out, `${who}-${String(++shot).padStart(2, "0")}-${name.replace(/[^\w-]+/g, "_").slice(0, 50)}.png`) }).catch(() => undefined);
    },
    think: (min = 600, max = 1800) => page.waitForTimeout(min + Math.random() * (max - min)),
    close: () => context.close(),
  };
}

export const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const tile = (page, product) => page.getByRole("button", { name: new RegExp(`€/kg, ${escape(product)}(,|$)`) });
export const scaleKey = (page, grams) => {
  const kg = (grams / 1000).toFixed(3).replace(".", ",");
  const short = grams < 1000 ? `${grams} g` : `${grams / 1000} kg`;
  return page.getByRole("button", { name: new RegExp(`^(${escape(kg)} kg|${escape(short)})$`) });
};
export const euros = (text) => Math.round(Number(text.replace(/\./g, "").replace(",", ".")) * 100);
export const money = (cents) => (cents / 100).toFixed(2);

/** Signs in on whatever PIN screen is showing, with the big demo button or the keypad. */
export async function pin(page, code) {
  const demoKey = page.getByRole("button", { name: new RegExp(`Entrar con el PIN ${code}`) });
  const pad = page.getByRole("button", { name: "1", exact: true });
  await expect(demoKey.or(pad).first()).toBeVisible();
  if (await demoKey.count()) await demoKey.click();
  else for (const digit of code) await page.getByRole("button", { name: digit, exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

export async function openTill(p, shop) {
  await p.step(`open till ${shop}`, async () => {
    await p.page.goto(`/pos/${shop}`);
    if (new URL(p.page.url()).pathname === "/login") await pin(p.page, "5678");
    await expect(p.page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
  });
}

export async function owner(p, screen) {
  await p.step(`open ${screen}`, async () => {
    await p.page.goto(screen);
    if (new URL(p.page.url()).pathname === "/login") await pin(p.page, "1234");
    await expect(p.page.getByRole("main").getByRole("heading").first()).toBeVisible();
    await expect(p.page.getByText(/^Cargando/)).toHaveCount(0);
  });
}

/** Weighs and taps each [product, grams], charges, and returns the amount the screen confirms, in cents. */
export async function sell(p, lines, { pay, charge = "click" } = {}) {
  const { page } = p;
  for (const [product, grams] of lines) {
    await p.step(`add ${product}`, async () => {
      await scaleKey(page, grams).click();
      if (!(await tile(page, product).isVisible())) await page.getByRole("radio", { name: "Todo" }).click();
      await tile(page, product).click();
    });
  }
  if (pay) await page.getByRole("radio", { name: pay }).click();
  const button = page.getByRole("button", { name: "Cobrar" });
  await p.step("charge", async () => {
    if (charge === "double") await button.dblclick();
    else await button.click();
    await expect(page.getByText(/^Cobrado /).first()).toBeVisible();
  });
  const text = await page.getByText(/^Cobrado /).first().innerText();
  return euros(/([\d.]+,\d{2})/.exec(text)[1]);
}

/** The day's takings on "Cierre del día", in cents. */
export async function closingTakings(p) {
  await owner(p, "/admin/cierre");
  const text = (await p.page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const match = /Ventas = (?:igual a )?([\d.]+,\d{2}) €/.exec(text);
  if (!match) throw new Error(`no takings on the closing screen: ${text.slice(0, 400)}`);
  return euros(match[1]);
}

export async function inventory(page) {
  const res = await page.request.get("/api/pos/inventory");
  if (res.status() !== 200) throw new Error(`inventory ${res.status()}`);
  return res.json();
}

/** Grams that `mine` holds less (or more) than `control`, by "shop product", where they differ. */
export function stockDifference(mine, control) {
  const names = new Map([...control.products, ...mine.products].map((pr) => [pr.id, pr.name]));
  const map = (data) => new Map(data.inventory.map((r) => [`${r.shop_id} ${names.get(r.product_id)}`, r.remaining_grams]));
  const a = map(mine);
  const b = map(control);
  const out = {};
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const delta = (a.get(key) ?? 0) - (b.get(key) ?? 0);
    if (delta !== 0) out[key] = delta;
  }
  return out;
}
export const sameRecord = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
