// Public demo with 1, 10, 30 and 60 visitors at once, with human pauses. Most are HTTP visitors making the
// requests the screens make; a few are real browsers that time what a person waits for. Every HTTP visitor's
// stock is compared, to the gram, with a visitor who changed nothing.   node tests/load/demo/crowd.mjs
import fs from "node:fs";
import os, { tmpdir } from "node:os";
import path from "node:path";
import { startDemo, ROOT } from "./server.mjs";
import { expect, LAPTOP, launch, owner, person, PHONE, recorder, sameRecord, sell, stockDifference } from "./kit.mjs";

process.env.LOAD_MANIFEST = path.join(ROOT, ".next/server/server-reference-manifest.json");
const { Client, latencyTable, pick, rand, samples, sleep, uuid, lineCents, toCents } = await import("../lib.mjs");

const out = path.resolve(process.env.LOAD_OUT ?? path.join(tmpdir(), "huerta-demo-crowd"));
const rec = recorder(out);
const port = Number(process.env.LOAD_PORT ?? 3200);
const LEVELS = (process.env.LEVELS ?? "1,10,30,60").split(",").map(Number);
const think = (min = 2, max = 7) => sleep(1000 * (min + Math.random() * (max - min)));

/** Busy share of all cores, sampled each second while `stop` is not set. */
function cpu() {
  const read = () => os.cpus().reduce((a, c) => [a[0] + c.times.idle, a[1] + Object.values(c.times).reduce((x, y) => x + y, 0)], [0, 0]);
  const values = [];
  let last = read();
  const timer = setInterval(() => {
    const now = read();
    values.push(1 - (now[0] - last[0]) / (now[1] - last[1]));
    last = now;
  }, 1000);
  return () => {
    clearInterval(timer);
    const pct = (v) => Math.round(v * 100);
    return { mean: pct(values.reduce((a, b) => a + b, 0) / (values.length || 1)), max: pct(Math.max(0, ...values)) };
  };
}

const stockOf = async (client) => (await client.request("GET /api/pos/inventory", "/api/pos/inventory")).json;

let refusedTransfers = 0;
async function httpVisitor(control, mismatches) {
  const c = new Client();
  const shop = rand(1, 3);
  const get = (label, url) => c.request(label, url);
  await get("page /", "/");
  await think();
  await get("page /login", `/login?next=/pos/${shop}`);
  await think(1, 3);
  const till = await c.login("5678", `/pos/${shop}`);
  if (!till.ok) return mismatches.push(`till login: ${till.error.code}`);
  await get("page /pos", `/pos/${shop}`);
  let view = await stockOf(c);
  if (!view?.products) return mismatches.push("no inventory");
  const sold = {};
  for (let i = 0; i < 3; i++) {
    await think(4, 9);
    const items = Array.from({ length: rand(1, 3) }, () => {
      const p = pick(view.products);
      return { product_id: p.id, grams_sold: rand(1, 8) * 125, price_per_kg: p.current_retail_price_per_kg };
    });
    const sale = { sale_id: uuid(), shop_id: shop, payment_method: pick(["cash", "card", "bizum"]), items, sold_at: new Date().toISOString(), device_id: "crowd" };
    let res = await c.post("POST /api/pos/sales", "/api/pos/sales", sale);
    for (let retry = 0; res.status !== 200 && retry < 3; retry++) {
      await sleep(2000 * 2 ** retry);
      res = await c.post("POST /api/pos/sales (resend)", "/api/pos/sales", sale);
    }
    if (res.status !== 200) {
      mismatches.push(`sale not accepted: ${res.status}`);
      continue;
    }
    const expected = items.reduce((s, it) => s + lineCents(it.grams_sold, toCents(it.price_per_kg)), 0);
    if (toCents(res.json.total_amount) !== expected) mismatches.push(`total ${res.json.total_amount} != ${expected}`);
    for (const it of items) {
      const key = `${shop} ${view.products.find((p) => p.id === it.product_id).name}`;
      sold[key] = (sold[key] ?? 0) - it.grams_sold;
    }
    await stockOf(c);
  }
  await think();
  const admin = await c.login("1234", "/admin");
  if (!admin.ok) return mismatches.push(`owner login: ${admin.error.code}`);
  await get("page /admin", "/admin");
  await think();
  if (Math.random() < 0.3) {
    view = await stockOf(c);
    const pending = view?.transfers?.find((t) => t.status === "pending");
    if (pending) {
      const r = await c.action("action approveTransfer", "approveTransfer", "/admin", { transfer_id: pending.id });
      if (r.error?.code === "TRANSFER_EXCEEDS_STOCK") refusedTransfers += 1; // the shop no longer has it: a correct refusal
      else if (!r.ok) mismatches.push(`approve: ${r.error.code}`);
      else {
        const name = view.products.find((p) => p.id === pending.product_id)?.name;
        for (const [s, sign] of [[pending.from_shop_id, -1], [pending.to_shop_id, 1]]) sold[`${s} ${name}`] = (sold[`${s} ${name}`] ?? 0) + sign * pending.grams_amount;
      }
    }
  }
  await get("page /admin/cierre", "/admin/cierre");
  await think();
  await get("page /admin/compra", "/admin/compra");
  await think();
  const [mine, untouched] = await Promise.all([stockOf(c), stockOf(control)]);
  if (!mine?.inventory || !untouched?.inventory) return mismatches.push("no inventory at the end");
  const difference = stockDifference(mine, untouched);
  for (const key of Object.keys(sold)) if (sold[key] === 0) delete sold[key];
  if (!sameRecord(difference, sold)) mismatches.push(`stock: got ${JSON.stringify(difference)} want ${JSON.stringify(sold)}`);
}

async function browserVisitor(browser, level, i) {
  const p = await person(browser, rec, `L${level}-${i}`, `http://localhost:${port}`, i % 2 === 0 ? PHONE : LAPTOP, { ip: `198.51.${level}.${i + 1}` });
  try {
    await think(1, 4);
    await p.step("first screen", async () => {
      await p.page.goto("/");
      await expect(p.page.getByRole("heading", { name: "¿Dónde trabajas hoy?" })).toBeVisible();
    });
    await think();
    await p.step("Tienda 1", async () => {
      await p.page.getByRole("link", { name: /Tienda 1/ }).first().click();
      await expect(p.page.getByRole("button", { name: /Entrar con el PIN 5678/ })).toBeVisible();
    });
    await p.step("PIN to till", async () => {
      await p.page.getByRole("button", { name: /Entrar con el PIN 5678/ }).click();
      await expect(p.page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
    });
    await think();
    await sell(p, [["Naranja", 500]]);
    await think();
    await sell(p, [["Banana", 250]]);
    for (const screen of ["/admin", "/admin/cierre", "/admin/compra", "/admin/unloading", "/admin/ajustes"]) {
      await think();
      await owner(p, screen);
    }
  } catch (err) {
    rec.check(`L${level}-${i} reaches the end`, false, err.message.slice(0, 300));
  } finally {
    await p.close();
  }
}

const results = [];
// The first visitor after a quiet while: a server that has just started, three times.
const cold = [];
let server;
const browser = await launch();
for (let n = 0; n < 3; n++) {
  server = await startDemo(port);
  const p = await person(browser, rec, `cold${n}`, server.url, PHONE, {});
  const started = performance.now();
  await p.page.goto("/");
  await expect(p.page.getByRole("heading", { name: "¿Dónde trabajas hoy?" })).toBeVisible();
  const first = Math.round(performance.now() - started);
  await p.page.getByRole("link", { name: /Tienda 1/ }).first().click();
  await p.page.getByRole("button", { name: /Entrar con el PIN 5678/ }).click();
  const clicked = performance.now();
  await expect(p.page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
  cold.push({ firstScreenMs: first, pinToTillMs: Math.round(performance.now() - clicked) });
  await p.close();
  if (n < 2) server.stop();
}
console.log("cold starts:", JSON.stringify(cold));

try {
  const control = new Client();
  await control.login("1234", "/admin");
  for (const level of LEVELS) {
    // Timings mean little while other programs use the machine: wait (up to 5 minutes) for a quiet stretch.
    let baseline;
    for (let waited = 0; ; waited += 5) {
      const stopBase = cpu();
      await sleep(5000);
      baseline = stopBase();
      if (baseline.mean <= Number(process.env.QUIET ?? 20) || waited >= 300) break;
    }
    refusedTransfers = 0;
    const from = samples.length;
    const stepsFrom = rec.steps.length;
    const problemsFrom = rec.problems.length;
    const mismatches = [];
    const browsers = Math.min(level, level === 1 ? 1 : 3);
    const stop = cpu();
    const started = Date.now();
    await Promise.all([
      ...Array.from({ length: browsers }, (_, i) => browserVisitor(browser, level, i)),
      ...Array.from({ length: level - browsers }, async () => {
        await sleep(Math.random() * 10_000);
        await httpVisitor(control, mismatches).catch((err) => mismatches.push(err.message.slice(0, 200)));
      }),
    ]);
    // With one visitor the browser is the visitor; one HTTP visitor after it checks the figures.
    if (level === 1) await httpVisitor(control, mismatches);
    const busy = stop();
    const run = samples.slice(from);
    const steps = rec.steps.slice(stepsFrom);
    const byStep = {};
    for (const s of steps) (byStep[s.name.replace(/^add .*/, "add product")] ??= []).push(s.ms);
    const browserTimes = Object.fromEntries(
      Object.entries(byStep).map(([name, ms]) => {
        ms.sort((a, b) => a - b);
        return [name, { n: ms.length, median: ms[Math.floor(ms.length / 2)], max: ms.at(-1), over1s: ms.filter((m) => m > 1000).length }];
      }),
    );
    const result = {
      visitors: level,
      browsers,
      seconds: Math.round((Date.now() - started) / 1000),
      requests: run.length,
      over1s: run.filter((s) => s.ms > 1000).length,
      errors: run.filter((s) => s.status === 0 || s.status >= 500).length,
      cpuBefore: baseline,
      cpuDuring: busy,
      mismatches,
      refusedTransfers,
      browserProblems: rec.problems.slice(problemsFrom),
      http: latencyTable(from),
      browserTimes,
    };
    results.push(result);
    console.log(`--- ${level} visitors`, JSON.stringify({ ...result, http: undefined, browserTimes: undefined, browserProblems: result.browserProblems.length, mismatches: mismatches.slice(0, 5) }));
    console.table(result.http);
    console.table(result.browserTimes);
    rec.check(`${level} visitors: every visitor's stock is the untouched shop plus their own changes`, mismatches.length === 0, `${mismatches.length} wrong of ${level} ${mismatches.slice(0, 2).join(" ; ")}`);
    rec.check(`${level} visitors: no 5xx or dropped request`, result.errors === 0, `${result.errors} of ${result.requests}`);
  }
} finally {
  await browser.close();
  server.stop();
  const log = fs.readFileSync(server.log, "utf8").split("\n").filter((l) => /"level":"(warn|error)"|\bError\b/.test(l));
  const kinds = {};
  for (const line of log) {
    const event = /"event":"([^"]+)"/.exec(line)?.[1] ?? line.slice(0, 80);
    kinds[event] = (kinds[event] ?? 0) + 1;
  }
  console.log("server log:", JSON.stringify(kinds));
  fs.writeFileSync(path.join(out, "crowd.json"), JSON.stringify({ cold, results, checks: rec.checks, problems: rec.problems, server: kinds }, null, 2));
}
console.log("done");
