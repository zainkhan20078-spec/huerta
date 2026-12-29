// One full day of the real shop app on its local test database (demo mode, `next dev`), in a clock of its
// own: three shops, three tablets each, deliveries, sales, waste, transfers, offline tills, one till switched
// off, the 21:30 report, the 04:30 message and the next morning. Everything this run does is written into a
// book, and every figure the app shows is checked against the book, to the gram and the cent.
//   node tests/load/day/day.mjs        LOAD_OUT: folder for the log, screenshots and day.json
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { serverClock } from "../demo/clock.mjs";
import { closingTakings, expect, launch, LAPTOP, money, openTill, owner, person, pin, recorder, scaleKey, TABLET, tile } from "../demo/kit.mjs";
import { Client, lineCents, pick, rand, sleep, table, toCents, uuid } from "../lib.mjs";
import { makeEnv, ORIGIN, startServer, stopServer } from "../server.mjs";

const out = path.resolve(process.env.LOAD_OUT ?? path.join(tmpdir(), "huerta-day"));
const rec = recorder(out);
const { check, note } = rec;

const D = process.env.LOAD_DAY ?? "2026-12-29"; // a Tuesday with no holiday
const addDay = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const E = addDay(D, 1);
const at = (day, time) => new Date(`${day}T${time}:00+01:00`);

const clock = serverClock(out);
await clock.set(at(D, "08:00"));
const env = makeEnv();
env.NODE_OPTIONS = clock.preload.join(" ");
env.LOAD_CLOCK_FILE = clock.file;
const server = await startServer(env, path.join(out, "server.log"));
const browser = await launch();
const SHOPS = [1, 2, 3];

/** What happened, independently of the database: grams by "shop|product", money by ticket. */
const book = { sales: [], waste: [], transfers: [] };
const tablets = {};
const browserTills = {};
let office;

async function setClock(day, time) {
  const instant = at(day, time);
  await clock.set(instant);
  for (const p of [...Object.values(browserTills), ...(office ? [office] : [])]) await p.context.clock.setSystemTime(instant);
  console.log(`--- ${day} ${time}`);
}

/** The simulated scale is per page load, so it is switched on again after a reload, as a tester would. */
async function withSimulator(p) {
  const key = p.page.getByRole("button", { name: /^0,250 kg$/ });
  if (await key.isVisible()) return;
  await p.page.getByRole("button", { name: "Ajustes de la balanza" }).click();
  const simulator = p.page.getByRole("dialog").getByRole("switch", { name: "Usar simulador" });
  if ((await simulator.getAttribute("aria-checked")) !== "true") await simulator.click();
  await p.page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(key).toBeVisible();
}

async function newBrowser(who, device, ip) {
  const p = await person(browser, rec, who, ORIGIN, device, { ip });
  await p.context.clock.install({ time: clock.now() });
  return p;
}

const inventory = async (c) => (await c.request("inventory", "/api/pos/inventory")).json;

function ticket(products, soldAt, shop) {
  const items = Array.from({ length: rand(1, 4) }, () => {
    const p = pick(products);
    return { product_id: p.id, grams_sold: rand(1, 24) * 85, price_per_kg: p.current_retail_price_per_kg };
  });
  return { sale_id: uuid(), shop_id: shop, payment_method: pick(["cash", "cash", "card", "bizum"]), items, sold_at: soldAt.toISOString(), device_id: `tablet-${shop}` };
}
const ticketCents = (sale) => sale.items.reduce((s, i) => s + lineCents(i.grams_sold, toCents(i.price_per_kg)), 0);

/** Posts a ticket, as the queue of a tablet does, and books it when the server takes it. */
async function deliver(client, sale, { tag = "", twice = false } = {}) {
  const send = () => client.post("sale", "/api/pos/sales", sale);
  const answers = twice ? await Promise.all([send(), send()]) : [await send()];
  const ok = answers.find((a) => a.status === 200);
  if (ok) {
    if (toCents(ok.json.total_amount) !== ticketCents(sale)) check(`ticket total ${tag}`, false, `${ok.json.total_amount} != ${money(ticketCents(sale))}`);
    book.sales.push({ ...sale, tag, cents: ticketCents(sale) });
  }
  return answers[0];
}

async function sellSome(shop, client, count, tag = "") {
  const view = await inventory(client);
  for (let i = 0; i < count; i++) {
    const res = await deliver(client, ticket(view.products, clock.now(), shop), { tag, twice: i === 0 });
    if (res.status !== 200) check(`sale accepted (${tag || `shop ${shop}`})`, false, `HTTP ${res.status} ${res.text.slice(0, 120)}`);
  }
}

async function waste(shop, client) {
  const view = await inventory(client);
  const have = view.inventory.filter((r) => r.shop_id === shop && r.remaining_grams > 800);
  const row = pick(have);
  const body = { event_id: uuid(), shop_id: shop, product_id: row.product_id, grams: rand(2, 30) * 15 };
  const answers = [await client.post("waste", "/api/pos/spoilage", body), await client.post("waste", "/api/pos/spoilage", body)];
  if (answers[0].status === 201) book.waste.push(body);
  else check("write-off accepted", false, `HTTP ${answers[0].status} ${answers[0].text.slice(0, 120)}`);
}

async function transfer(to, client, decision) {
  const view = await inventory(client);
  const crate = new Map(view.products.map((p) => [p.id, p.default_crate_weight_grams]));
  const from = view.inventory.filter((r) => r.shop_id !== to && crate.has(r.product_id) && r.remaining_grams > 2.5 * crate.get(r.product_id));
  const row = pick(from);
  const body = { from_shop_id: row.shop_id, to_shop_id: to, product_id: row.product_id, crates_requested: 1 };
  const answers = await Promise.all([client.post("transfer", "/api/pos/transfers", body), client.post("transfer", "/api/pos/transfers", body)]);
  const id = answers[0].json?.transfer?.id;
  if (!id || answers[1].json?.transfer?.id !== id) return check("double-tapped transfer makes one request", false, answers.map((a) => a.status).join(","));
  const call = () => office.client.action(decision, decision, "/admin", { transfer_id: id });
  const [r] = await Promise.all([call(), call()]);
  if (!r.ok) return check(`${decision} works`, false, r.error.code);
  if (decision === "approveTransfer") book.transfers.push({ ...body, grams: answers[0].json.transfer.grams_amount });
}

/** What the database and the screens must say, from the opening stock and the book. */
function expectedStock(opening, deliveries, { salesTags = null } = {}) {
  const stock = new Map(opening);
  const add = (shop, product, grams) => stock.set(`${shop}|${product}`, (stock.get(`${shop}|${product}`) ?? 0) + grams);
  for (const [key, grams] of deliveries) stock.set(key, (stock.get(key) ?? 0) + grams);
  for (const s of book.sales) if (!salesTags || !salesTags.includes(s.tag)) for (const i of s.items) add(s.shop_id, i.product_id, -i.grams_sold);
  for (const w of book.waste) add(w.shop_id, w.product_id, -w.grams);
  for (const t of book.transfers) {
    add(t.from_shop_id, t.product_id, -t.grams);
    add(t.to_shop_id, t.product_id, t.grams);
  }
  return stock;
}
const sumBy = (rows) => {
  const m = new Map();
  for (const r of rows) m.set(`${r.shop_id}|${r.product_id}`, (m.get(`${r.shop_id}|${r.product_id}`) ?? 0) + r.grams_delta);
  return m;
};
const differing = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => (a.get(k) ?? 0) !== (b.get(k) ?? 0));

const cron = async (job, query) => {
  const res = await fetch(`${ORIGIN}/api/cron/${job}${query}`, { headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const screen = async (page) => (await page.getByRole("main").innerText()).replace(/\s+/g, " ");

async function csvCrates(p) {
  const download = p.page.waitForEvent("download");
  await p.page.getByRole("button", { name: "Descargar la lista en CSV" }).first().click();
  const file = await (await download).path();
  const rows = fs.readFileSync(file, "utf8").replace(/^﻿/, "").trim().split(/\r?\n/).map((l) => l.split(";").map((c) => c.replace(/^"|"$/g, "")));
  const [head, ...body] = rows;
  return new Map(body.map((r) => [r[head.indexOf("Producto")], Number(r[head.indexOf("Comprar (cajas)")])]));
}

try {
  // ---------------------------------------------------------------- 08:00 opening
  office = await newBrowser("office", LAPTOP, "203.0.113.1");
  await office.page.goto("/login?next=/admin");
  await pin(office.page, env.OWNER_PIN);
  office.client = new Client("203.0.113.2");
  check("owner signs in", (await office.client.login(env.OWNER_PIN, "/admin")).ok);
  for (const page of ["/admin", "/admin/unloading", "/admin/ajustes", "/admin/cierre", "/admin/compra"]) await office.client.request("page", page);
  for (const shop of SHOPS) {
    tablets[shop] = [new Client(`203.0.113.${10 + shop}`), new Client(`203.0.113.${20 + shop}`)];
    for (const c of tablets[shop]) check(`tablet of shop ${shop} signs in`, (await c.login(env.STAFF_PIN, `/pos/${shop}`)).ok);
    const p = await newBrowser(`till${shop}`, TABLET, `203.0.113.${30 + shop}`);
    await p.page.goto(`/pos/${shop}`);
    await pin(p.page, env.STAFF_PIN);
    await openTill(p, shop);
    await withSimulator(p);
    browserTills[shop] = p;
  }
  const first = await table("inventory_ledger");
  const opening = sumBy(first);
  const openingIds = new Set(first.map((r) => r.id));
  const seedSales = new Set((await table("sales")).map((s) => s.id));

  // ---------------------------------------------------------------- 08:30 delivery, unloading, prices
  await setClock(D, "08:30");
  // As in a real shop, the owner has chosen each till: the demo's own default is not stored in the database.
  await owner(office, "/admin/ajustes");
  for (const shop of SHOPS) {
    const toggle = office.page.getByRole("article", { name: "Caja de la tienda", exact: true }).getByRole("switch", { name: `Tienda ${shop}` });
    const flip = async (key, state) => {
      await toggle.click();
      if (shop === 3) await office.shot("till-on-question");
      await office.page.getByRole("dialog").getByRole("button", { name: key }).click();
      await expect(toggle).toHaveAttribute("aria-checked", state);
    };
    await office.step(`set the till of Tienda ${shop} on`, async () => {
      if ((await toggle.getAttribute("aria-checked")) === "true") await flip("Apagar", "false");
      await flip("Encender", "true");
    });
  }
  const request = uuid();
  const manual = {
    request_id: request,
    product_name: "Fresón de prueba",
    category_bracket: "Fruta",
    cost_per_kg: 2,
    total_weight_kg: 30,
    crate_weight_kg: 5,
    crates_by_shop: { 1: 2, 2: 2, 3: 2 },
    markup_percent: 75,
    final_retail_price_per_kg: 3.5,
    is_promo: false,
    supplier_name: null,
  };
  const twice = await Promise.all([0, 1].map(() => office.client.action("add", "createManualItem", "/admin/unloading", manual)));
  const again = await office.client.action("add", "createManualItem", "/admin/unloading", manual);
  check("'add by hand' sent twice and retried once adds one delivery line", [...twice, again].every((r) => r.ok) && new Set([...twice, again].map((r) => r.data?.invoice_line_id)).size === 1, [...twice, again].map((r) => r.ok || r.error.code).join(","));
  const draft = (await table("invoice_lines")).filter((l) => l.status === "draft" && l.crates_bought > l.crates_unloaded);
  for (const line of draft.slice(0, 3)) {
    let left = line.crates_bought - line.crates_unloaded;
    for (const shop of SHOPS) {
      const crates = shop === 3 ? left : Math.min(left, Math.ceil((line.crates_bought - line.crates_unloaded) / 3));
      if (crates < 1) continue;
      const r = await office.client.action("unload", "confirmUnloading", "/admin/unloading", { invoice_line_id: line.id, shop_id: shop, confirmed_crates: crates, ai_detected_crates: null, photo_url: null, product_image_url: null });
      if (r.ok) left -= crates;
      else check("unloading accepted", false, r.error.code);
    }
  }
  await owner(office, "/admin/unloading");
  await office.shot("unloading-before-publish");
  await office.step("publish the morning's delivery", async () => {
    await office.page.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
    await office.shot("publish-question");
    await office.page.getByRole("dialog").getByRole("button", { name: "Publicar", exact: true }).click();
    await expect(office.page.getByRole("dialog")).toHaveCount(0);
  });
  await office.shot("published");
  const afterDelivery = await table("inventory_ledger");
  const delivered = afterDelivery.filter((r) => !openingIds.has(r.id));
  const deliveries = sumBy(delivered);
  const lines = await table("invoice_lines");
  const events = await table("unloading_events");
  const wrong = [];
  for (const line of lines) {
    const mine = events.filter((e) => e.invoice_line_id === line.id);
    const rows = delivered.filter((r) => mine.some((e) => e.id === r.reference_id));
    if (rows.length === 0) continue;
    const grams = rows.reduce((s, r) => s + r.grams_delta, 0);
    const crates = mine.reduce((s, e) => s + e.confirmed_crates, 0);
    const exact = (crates * line.total_weight_grams) / line.crates_bought;
    if (crates === line.crates_bought ? grams !== line.total_weight_grams : Math.abs(grams - exact) > mine.length) wrong.push(`${line.raw_product_name}: ${grams} g for ${crates}/${line.crates_bought} crates of ${line.total_weight_grams} g`);
  }
  check("the delivery enters stock with the weight of its invoice", delivered.length > 0 && wrong.length === 0 && delivered.every((r) => r.movement_type === "unloading"), `${delivered.length} stock rows; ${wrong.join("; ")}`);

  // ---------------------------------------------------------------- the trading day
  await setClock(D, "09:05");
  for (const shop of SHOPS) await openTill(browserTills[shop], shop);
  async function screenSale(shop, label) {
    const p = browserTills[shop];
    const page = p.page;
    await withSimulator(p);
    const grams = pick([250, 500, 1000]);
    const product = pick(["Naranja", "Plátano de Canarias", "Patata", "Cebolla", "Manzana Golden"]);
    await p.step("add a product", async () => {
      await page.getByRole("button", { name: "Cero", exact: true }).click(); // the last customer took it off the pan
      await scaleKey(page, grams).click();
      if (!(await tile(page, product).isVisible())) await page.getByRole("radio", { name: "Todo" }).click();
      await tile(page, product).click();
    });
    const price = Number(/(\d+,\d{2})\s€\/kg/.exec(await tile(page, product).getAttribute("aria-label"))[1].replace(",", "."));
    await p.step("charge", async () => {
      await page.getByRole("button", { name: "Cobrar" }).click();
      await expect(page.getByText(/^Cobrado /).first()).toBeVisible();
    });
    const shown = await page.getByText(/^Cobrado /).first().innerText();
    const cents = lineCents(grams, Math.round(price * 100));
    if (!shown.includes(money(cents).replace(".", ","))) check(`till ${shop} charges the price on the tile`, false, `${shown} vs ${money(cents)}`);
    const products = await table("products");
    const id = products.find((x) => x.name === product).id;
    book.sales.push({ shop_id: shop, items: [{ product_id: id, grams_sold: grams, price_per_kg: price }], cents, tag: label, payment_method: "cash" });
  }

  const slots = ["09:20", "10:30", "12:00", "13:45", "17:10", "18:40", "20:10"];
  let held = [];
  for (const time of slots) {
    await setClock(D, time);
    if (time === "20:10") {
      // An owner session lasts 12 hours, so the one of the morning is over.
      const stale = await office.client.action("expired", "approveTransfer", "/admin", { transfer_id: uuid() });
      note(`12 hours after signing in, the owner's request answers ${stale.error?.code}: the PIN is asked again`);
      office.client = new Client("203.0.113.2");
      await office.client.login(env.OWNER_PIN, "/admin");
      await office.page.goto("/login?next=/admin");
      await pin(office.page, env.OWNER_PIN);
    }
    if (time === "10:30") {
      await browserTills[2].context.setOffline(true);
      console.log("till 2 (browser) loses its network");
    }
    if (time === "13:45") {
      await browserTills[2].context.setOffline(false);
      await browserTills[2].step("till 2 sends what it sold offline", async () => {
        await expect.poll(() => browserTills[2].page.evaluate(() => new Promise((done) => {
          const open = indexedDB.open("fruterias-pos");
          open.onsuccess = () => {
            const count = open.result.transaction("pendingSales").objectStore("pendingSales").count();
            count.onsuccess = () => done(count.result);
          };
        })), { timeout: 60_000 }).toBe(0);
      });
      await browserTills[2].shot("back-online");
    }
    if (time === "17:10") {
      // A second tablet of shop 3 has sold while offline, then the owner switches that till off.
      const view = await inventory(tablets[3][1]);
      held = Array.from({ length: 3 }, () => ticket(view.products, clock.now(), 3));
      await owner(office, "/admin/ajustes");
      const toggle = office.page.getByRole("article", { name: "Caja de la tienda", exact: true }).getByRole("switch", { name: "Tienda 3" });
      await office.step("switch the till of Tienda 3 off", async () => {
        await toggle.click();
        await office.shot("till-off-question");
        await office.page.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
        await expect(toggle).toHaveAttribute("aria-checked", "false");
      });
      await sleep(10_000);
      await browserTills[3].shot("till-3-switched-off-without-reload");
      check("the open till of Tienda 3 says it is switched off, without a reload", (await browserTills[3].page.getByText(/La caja está apagada/).count()) > 0);
      for (const sale of held) {
        const res = await deliver(tablets[3][1], sale, { tag: "held-before-switch-off" });
        if (res.status !== 200) check("sales made before the till was switched off still arrive", false, `HTTP ${res.status}`);
      }
      const late = ticket(view.products, clock.now(), 3);
      const res = await deliver(tablets[3][1], late, { tag: "after-switch-off" });
      note(`a new sale posted for Tienda 3 after its till was switched off: HTTP ${res.status}`);
    }
    for (const shop of SHOPS) {
      const off = shop === 3 && time >= "17:10";
      if (!off) {
        await sellSome(shop, tablets[shop][0], 5);
        await sellSome(shop, tablets[shop][1], shop === 3 ? 3 : 4);
        if (shop === 2 && time >= "10:30" && time < "13:45") await screenSale(2, "offline-browser");
        else await screenSale(shop, "screen");
      }
      await waste(shop, tablets[shop][0]);
    }
    const asking = pick(SHOPS);
    await transfer(asking, tablets[asking][0], "approveTransfer");
  }
  // Each shop asks once for itself (staff may only request into their own shop).
  for (const shop of SHOPS) await transfer(shop, tablets[shop][1], shop === 2 ? "rejectTransfer" : "approveTransfer");

  // Waste on screen at the till that is switched off.
  {
    const p = browserTills[3];
    await openTill(p, 3);
    await withSimulator(p);
    await p.step("waste 250 g on the switched-off till", async () => {
      const merma = p.page.getByRole("radio", { name: "Merma" }).or(p.page.getByRole("button", { name: "Merma", exact: true })).first();
      if ((await merma.getAttribute("aria-pressed")) !== "true") await merma.click();
      await scaleKey(p.page, 250).click();
      if (!(await tile(p.page, "Patata").isVisible())) await p.page.getByRole("radio", { name: "Todo" }).click();
      await tile(p.page, "Patata").click();
      const dialog = p.page.getByRole("dialog", { name: "Se tira: Patata" });
      // The green key hears nothing for the first 400 ms; the entry goes after ten seconds, or with the next one.
      await p.page.waitForTimeout(500);
      await dialog.getByRole("button", { name: "Apuntar 0,250 kg de Patata" }).click();
      await expect(dialog).toBeHidden();
      await p.page.waitForTimeout(12_000);
    });
    const patata = (await table("products")).find((x) => x.name === "Patata").id;
    book.waste.push({ shop_id: 3, product_id: patata, grams: 250 });
  }

  // Ask for more than a shop has: the approval must be refused and nothing may move.
  {
    const view = await inventory(tablets[1][0]);
    const crate = new Map(view.products.map((p) => [p.id, p.default_crate_weight_grams]));
    const row = view.inventory.find((r) => r.shop_id === 2 && crate.has(r.product_id) && r.remaining_grams > 0 && r.remaining_grams < 40 * crate.get(r.product_id));
    const asked = await tablets[1][0].post("transfer", "/api/pos/transfers", { from_shop_id: 2, to_shop_id: 1, product_id: row.product_id, crates_requested: 50 });
    const r = await office.client.action("approveTransfer", "approveTransfer", "/admin", { transfer_id: asked.json.transfer.id });
    check("a transfer of more than the shop has is refused", !r.ok && r.error.code === "TRANSFER_EXCEEDS_STOCK", r.ok ? "approved" : `${r.error.code}: ${r.error.message}`);
    await owner(office, "/admin");
    await office.shot("resumen-with-the-refused-request");
  }

  // A tablet of shop 1 loses its network before closing and gets it back next morning.
  const view1 = await inventory(tablets[1][1]);
  const overnight = [];
  await setClock(D, "20:25");
  for (let i = 0; i < 4; i++) overnight.push(ticket(view1.products, clock.now(), 1));

  // ---------------------------------------------------------------- 21:30
  await setClock(D, "20:40");
  const early = await cron("nightly-report", "");
  check("the closing report does not run before 21:00", early.json?.skipped === "OUTSIDE_WINDOW", JSON.stringify(early.json).slice(0, 200));
  await setClock(D, "21:30");
  const real = await cron("nightly-report", "");
  note(`the scheduled 21:30 call with no bot configured answers HTTP ${real.status} ${real.json?.error?.code ?? ""}`);
  const nightly = await cron("nightly-report", "?dry_run=1");
  check("the 21:30 report can be worked out", nightly.status === 200, `HTTP ${nightly.status}`);
  fs.writeFileSync(path.join(out, "nightly.txt"), nightly.json?.text ?? JSON.stringify(nightly.json));

  const products = await table("products");
  const nameOf = new Map(products.map((p) => [p.id, p.name]));
  async function verifyReport(tag, report) {
    const sold = new Map();
    for (const s of book.sales)
      for (const i of s.items) {
        const key = `${s.shop_id}|${i.product_id}`;
        const e = sold.get(key) ?? { grams: 0, cents: 0 };
        e.grams += i.grams_sold;
        e.cents += lineCents(i.grams_sold, toCents(i.price_per_kg));
        sold.set(key, e);
      }
    const got = new Map(report.products.flatMap((p) => p.by_shop.filter((b) => b.grams_sold).map((b) => [`${b.shop_id}|${p.product_id}`, { grams: b.grams_sold, cents: toCents(b.revenue) }])));
    const bad = differing(new Map([...sold].map(([k, v]) => [k, v.grams])), new Map([...got].map(([k, v]) => [k, v.grams])));
    const badMoney = [...sold].filter(([k, v]) => got.get(k)?.cents !== v.cents);
    check(`${tag}: grams per product and shop equal the book`, bad.length === 0, `${sold.size} pairs, ${bad.length} differ ${bad.slice(0, 3).map((k) => `${k.split("|")[0]} ${nameOf.get(k.split("|")[1])}`).join(", ")}`);
    check(`${tag}: euros per product and shop equal the book`, badMoney.length === 0, `${badMoney.length} differ`);
    const perShop = report.shop_totals.map((t) => {
      const mine = book.sales.filter((s) => s.shop_id === t.shop_id);
      return { shop: t.shop_id, ok: toCents(t.revenue) === mine.reduce((a, s) => a + s.cents, 0) && t.tickets === mine.length, got: `${t.revenue}/${t.tickets}`, want: `${money(mine.reduce((a, s) => a + s.cents, 0))}/${mine.length}` };
    });
    check(`${tag}: takings and tickets per shop equal the book`, perShop.every((s) => s.ok), perShop.map((s) => `shop ${s.shop} ${s.got} (book ${s.want})`).join("; "));
    const total = book.sales.reduce((a, s) => a + s.cents, 0);
    check(`${tag}: total of the three shops equals the book`, toCents(report.combined.revenue) === total, `${report.combined.revenue} / ${money(total)}`);
    const wasted = new Map();
    for (const w of book.waste) wasted.set(`${w.shop_id}|${w.product_id}`, (wasted.get(`${w.shop_id}|${w.product_id}`) ?? 0) + w.grams);
    const reported = new Map(report.spoilage.flatMap((s) => s.items.map((i) => [`${s.shop_id}|${i.product_id}`, i.grams])));
    check(`${tag}: waste per product and shop equals the book`, differing(wasted, reported).length === 0, `${wasted.size} pairs, ${differing(wasted, reported).length} differ`);
  }
  if (nightly.json?.report) {
    await verifyReport("21:30 report", nightly.json.report);
    const want = expectedStock(opening, deliveries);
    const badStock = nightly.json.report.products.filter((p) => p.stock_grams !== null && p.stock_grams !== p.stock_shops.reduce((a, shop) => a + Math.max(0, want.get(`${shop}|${p.product_id}`) ?? 0), 0));
    check("21:30 report: unsold stock equals the book", badStock.length === 0, `${nightly.json.report.products.length} products, ${badStock.length} differ ${badStock.slice(0, 3).map((p) => `${p.product_name} says ${p.stock_grams}`).join(", ")}`);
    note(`21:30 report: till off part of the day in shops ${JSON.stringify(nightly.json.report.part_day_shops)}, unknown sales in ${JSON.stringify(nightly.json.report.unknown_shops)}`);
  }

  const ledgerNow = sumBy(await table("inventory_ledger"));
  const want = expectedStock(opening, deliveries);
  check("21:30: stock in every shop equals opening + delivery - sales - waste +- transfers", differing(ledgerNow, want).length === 0, `${want.size} shop/product pairs, ${differing(ledgerNow, want).length} differ`);
  const live = await inventory(tablets[1][0]);
  const shown = new Map(live.inventory.map((r) => [`${r.shop_id}|${r.product_id}`, r.remaining_grams]));
  const active = new Set(live.products.map((p) => p.id));
  const badLive = [...want].filter(([k, v]) => active.has(k.split("|")[1]) && (shown.get(k) ?? 0) !== v);
  check("21:30: what the tills are shown equals the book", badLive.length === 0, `${badLive.length} differ`);
  const fresh = (await table("sales")).filter((s) => !seedSales.has(s.id));
  check("21:30: each sale is stored once", fresh.length === book.sales.length && fresh.reduce((a, s) => a + toCents(s.total_amount), 0) === book.sales.reduce((a, s) => a + s.cents, 0), `${fresh.length} stored, ${book.sales.length} in the book`);

  const takings = await closingTakings(office);
  await office.shot("cierre-2130");
  const closing = await screen(office.page);
  const total = book.sales.reduce((a, s) => a + s.cents, 0);
  check("Cierre del día: the takings equal the book", takings === total, `${money(takings)} / ${money(total)}`);
  const kg = (grams) => (grams / 1000).toLocaleString("es-ES", { minimumFractionDigits: 3, useGrouping: "always" });
  const soldGrams = book.sales.reduce((a, s) => a + s.items.reduce((b, i) => b + i.grams_sold, 0), 0);
  const wasteGrams = book.waste.reduce((a, w) => a + w.grams, 0);
  note(`Cierre at 21:30 reads: ${closing.slice(0, 520)}`);
  note(`book: sold ${kg(soldGrams)} kg, waste ${kg(wasteGrams)} kg`);
  await owner(office, "/admin");
  await office.shot("resumen-2130");

  await owner(office, "/admin/compra");
  await office.shot("compra-2130");
  const list2130 = await csvCrates(office);
  check("21:30: the buying list is for tomorrow", (await screen(office.page)).includes(`${Number(E.slice(8))} de diciembre`), (await screen(office.page)).slice(0, 160));

  // ---------------------------------------------------------------- 04:30
  await setClock(E, "04:30");
  const scheduled = await cron("morning-forecast", "");
  note(`the scheduled 04:30 call with no bot configured answers HTTP ${scheduled.status} ${scheduled.json?.error?.code ?? ""}`);
  const morning = await cron("morning-forecast", "?dry_run=1");
  check("the 04:30 message can be worked out", morning.status === 200, `HTTP ${morning.status}`);
  fs.writeFileSync(path.join(out, "forecast.txt"), morning.json?.text ?? JSON.stringify(morning.json));
  await office.page.goto("/login?next=/admin/compra");
  if (new URL(office.page.url()).pathname === "/login") await pin(office.page, env.OWNER_PIN);
  await owner(office, "/admin/compra");
  await office.shot("compra-0430");
  const list0430 = await csvCrates(office);
  const forecast = new Map((morning.json?.forecast.products ?? []).map((p) => [p.product_name, p]));
  const vsMessage = [...list0430].filter(([name, crates]) => (forecast.get(name)?.recommended_crates ?? 0) !== crates);
  check("04:30: the message and the buying screen say the same number of crates", vsMessage.length === 0 && list0430.size > 0, `${list0430.size} lines, ${vsMessage.length} differ ${vsMessage.slice(0, 4).map(([n, c]) => `${n}: screen ${c}, message ${forecast.get(n)?.recommended_crates}`).join("; ")}`);
  const changed = [...new Set([...list2130.keys(), ...list0430.keys()])].filter((n) => (list2130.get(n) ?? 0) !== (list0430.get(n) ?? 0));
  check("the list seen at 21:30 is the 04:30 message to the crate", changed.length === 0, `${changed.length} products differ ${changed.slice(0, 4).map((n) => `${n}: ${list2130.get(n)} -> ${list0430.get(n)}`).join("; ")}`);
  const unknown = morning.json?.gaps.stock_unknown ?? [];
  const counted = SHOPS.filter((s) => !unknown.includes(`Tienda ${s}`));
  const badStock = [...forecast.values()].filter((p) => p.current_stock_grams !== counted.reduce((a, shop) => a + Math.max(0, want.get(`${shop}|${p.product_id}`) ?? 0), 0));
  check("04:30: the stock it takes off equals the book", badStock.length === 0, `${forecast.size} products, ${badStock.length} differ; stock not counted for ${JSON.stringify(unknown)} ${badStock.slice(0, 3).map((p) => `${p.product_name} ${p.current_stock_grams}`).join(", ")}`);

  // ---------------------------------------------------------------- next morning
  await setClock(E, "08:00");
  for (const sale of overnight) {
    const res = await deliver(tablets[1][1], sale, { tag: "overnight", twice: true });
    if (res.status !== 200) check("the tablet that was offline overnight delivers", false, `HTTP ${res.status} ${res.text.slice(0, 120)}`);
  }
  const rerun = await cron("nightly-report", `?dry_run=1&date=${D}`);
  if (rerun.json?.report) await verifyReport("report of the day, asked again next morning", rerun.json.report);
  await office.page.goto(`/login?next=/admin/cierre`);
  if (new URL(office.page.url()).pathname === "/login") await pin(office.page, env.OWNER_PIN);
  await office.page.goto(`/admin/cierre?dia=${D}`);
  await expect(office.page.getByRole("heading", { name: /^Cierre del / })).toBeVisible();
  await office.shot("cierre-next-morning");
  const next = await screen(office.page);
  const newTotal = book.sales.reduce((a, s) => a + s.cents, 0);
  const m = /Ventas = (?:igual a )?([\d.]+,\d{2}) €/.exec(next);
  check("Cierre next morning: the late tickets are in the day they were sold", m && Math.round(Number(m[1].replace(/\./g, "").replace(",", ".")) * 100) === newTotal, `${m?.[1]} / ${money(newTotal)}`);
  note(`Cierre next morning reads: ${next.slice(0, 400)}`);
  const finalWant = expectedStock(opening, deliveries);
  const finalLedger = sumBy(await table("inventory_ledger"));
  check("end: stock equals the book to the gram", differing(finalLedger, finalWant).length === 0, `${differing(finalLedger, finalWant).length} differ`);
} catch (err) {
  check("the day runs to its end", false, err.stack?.slice(0, 700));
} finally {
  await browser.close();
  stopServer(server);
  const log = fs.readFileSync(path.join(out, "server.log"), "utf8");
  rec.serverEvents = {};
  for (const [, level, event] of log.matchAll(/"level":"(warn|error)","event":"([^"]+)"/g)) rec.serverEvents[`${level} ${event}`] = (rec.serverEvents[`${level} ${event}`] ?? 0) + 1;
  rec.book = { tickets: book.sales.length, wasteEntries: book.waste.length, transfersApproved: book.transfers.length, takings: money(book.sales.reduce((a, s) => a + s.cents, 0)) };
  fs.writeFileSync(path.join(out, "day.json"), JSON.stringify(rec, null, 2));
  fs.rmSync(env.DEMO_DATA_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
console.log("book:", JSON.stringify(rec.book), "\nserver:", JSON.stringify(rec.serverEvents));
console.table(rec.steps.filter((s) => s.ms > 1000));
console.log("browser problems:", JSON.stringify(rec.problems).slice(0, 3000));
console.log(`${rec.checks.filter((c) => c.pass).length}/${rec.checks.length} checks passed`);
