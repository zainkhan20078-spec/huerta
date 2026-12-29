// The people of the public demo, one at a time, in real browsers.
//   PUBLIC_DEMO=1 npm run build   then   node tests/load/demo/journeys.mjs [names…]
// LOAD_OUT: folder for screenshots and journeys.json. LOAD_PORT: default 3200.
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { startDemo } from "./server.mjs";
import { closingTakings, expect, inventory, LAPTOP, launch, money, openTill, owner, person, PHONE, pin, recorder, sameRecord, scaleKey, sell, stockDifference, TABLET, tile } from "./kit.mjs";

const out = path.resolve(process.env.LOAD_OUT ?? path.join(tmpdir(), "huerta-demo-journeys"));
const rec = recorder(out);
const server = await startDemo(Number(process.env.LOAD_PORT ?? 3200));
const browser = await launch();
const base = server.url;
const newPerson = (who, device, options) => person(browser, rec, who, base, device, options);

/** A visitor who changes nothing, to compare against. */
async function control() {
  const c = await newPerson("control", LAPTOP, { ip: "198.51.100.200" });
  await c.page.goto("/login?next=/admin");
  await pin(c.page, "1234");
  return c;
}

const journeys = {
  async "visitor-phone"() {
    const p = await newPerson("phone", PHONE, { ip: "198.51.100.1" });
    await p.step("first screen (server just started)", async () => {
      await p.page.goto("/");
      await expect(p.page.getByRole("heading", { name: "¿Dónde trabajas hoy?" })).toBeVisible();
    });
    await p.shot("home");
    await p.think();
    await p.step("tap Tienda 1", async () => {
      await p.page.getByRole("link", { name: /Tienda 1/ }).first().tap();
      await expect(p.page.getByRole("button", { name: /Entrar con el PIN 5678/ })).toBeVisible();
    });
    await p.shot("pin");
    await p.step("enter demo PIN", async () => {
      await p.page.getByRole("button", { name: /Entrar con el PIN 5678/ }).tap();
      await expect(p.page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
    });
    await p.think();
    const cents = await sell(p, [["Banana", 500], ["Kiwi", 250]]);
    await p.shot("charged");
    await p.think();
    await p.step("Inicio", async () => {
      await p.page.getByRole("link", { name: /Inicio/ }).or(p.page.getByRole("button", { name: /Inicio/ })).first().tap();
      await expect(p.page.getByRole("heading", { name: "¿Dónde trabajas hoy?" })).toBeVisible();
    });
    await p.step("Cierre del día from the launcher", async () => {
      await p.page.getByRole("link", { name: /Cierre del día/ }).tap();
      await p.page.waitForURL(/\/login|\/admin\//);
      if (new URL(p.page.url()).pathname === "/login") await pin(p.page, "1234");
      await expect(p.page.getByRole("heading", { name: /^Cierre del / })).toBeVisible();
    });
    await p.shot("close");
    const sideways = () => p.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    rec.check("phone: the closing screen does not scroll sideways", (await sideways()) <= 0, `${await sideways()} px`);
    for (const screen of ["/admin/compra", "/admin", "/admin/unloading", "/admin/ajustes"]) {
      await owner(p, screen);
      await p.shot(screen);
      rec.check(`phone: ${screen} does not scroll sideways`, (await sideways()) <= 0, `${await sideways()} px`);
      await p.think(300, 900);
    }
    rec.note(`phone visitor charged ${money(cents)} €`);
    await p.close();
  },

  async "visitor-laptop"() {
    const p = await newPerson("laptop", LAPTOP, { ip: "198.51.100.2" });
    await p.step("first screen", async () => {
      await p.page.goto("/");
      await expect(p.page.getByRole("heading", { name: "¿Dónde trabajas hoy?" })).toBeVisible();
    });
    await p.shot("home");
    await p.step("Resumen from the launcher", async () => {
      await p.page.getByRole("link", { name: /Resumen/ }).click();
      await p.page.waitForURL(/login|admin/);
      await pin(p.page, "1234");
      await expect(p.page.getByRole("heading", { name: /^Hoy, / })).toBeVisible();
    });
    await p.shot("resumen");
    for (const name of ["Cierre", "Compra", "Descarga", "Funciones"]) {
      await p.think(400, 1200);
      await p.step(`tab ${name}`, async () => {
        const link = p.page.getByRole("link", { name, exact: true });
        const href = await link.getAttribute("href");
        await link.click();
        await p.page.waitForURL((u) => u.pathname === href);
        await expect(p.page.getByRole("main").getByRole("heading").first()).toBeVisible();
        await expect(p.page.getByText(/^Cargando/)).toHaveCount(0);
      });
      await p.shot(name);
    }
    await p.step("Salir", async () => {
      await p.page.getByRole("button", { name: "Salir" }).or(p.page.getByRole("link", { name: "Salir" })).first().click();
      await p.page.waitForURL((u) => !u.pathname.startsWith("/admin"));
    });
    await p.shot("after-salir");
    await p.close();
  },

  async "sell-close-buy"() {
    const p = await newPerson("closer", TABLET, { ip: "198.51.100.3" });
    const c = await control();
    const before = await closingTakings(p);
    const controlBefore = await closingTakings(c);
    await openTill(p, 2);
    const tickets = [
      await sell(p, [["Naranja", 1000], ["Banana", 500]]),
      await sell(p, [["Kiwi", 500]], { pay: "Tarjeta" }),
      await sell(p, [["Tomate Daniela", 2000], ["Patata", 2000], ["Cebolla", 1000]], { pay: "Bizum" }),
    ];
    await p.step("waste 250 g of Lechuga", async () => {
      await p.page.getByRole("radio", { name: "Merma" }).or(p.page.getByRole("button", { name: "Merma", exact: true })).first().click();
      await scaleKey(p.page, 250).click();
      if (!(await tile(p.page, "Lechuga").isVisible())) await p.page.getByRole("radio", { name: "Todo" }).click();
      await tile(p.page, "Lechuga").click();
      const dialog = p.page.getByRole("dialog", { name: "Se tira: Lechuga" });
      // The green key hears nothing for the first 400 ms; the entry goes after ten seconds, or with the next one.
      await p.page.waitForTimeout(500);
      await dialog.getByRole("button", { name: "Apuntar 0,250 kg de Lechuga" }).click();
      await expect(dialog).toBeHidden();
      await p.page.waitForTimeout(12_000);
    });
    await p.shot("till-after");
    await p.think();
    const after = await closingTakings(p);
    const controlAfter = await closingTakings(c);
    const sold = tickets.reduce((a, b) => a + b, 0);
    rec.check("close: the takings grew by exactly the three tickets", after - before - (controlAfter - controlBefore) === sold, `tickets ${money(sold)}, mine +${money(after - before)}, untouched shop +${money(controlAfter - controlBefore)}`);
    await p.shot("cierre");
    const difference = stockDifference(await inventory(p.page), await inventory(c.page));
    const expected = { "2 Naranja": -1000, "2 Banana": -500, "2 Kiwi": -500, "2 Tomate Daniela": -2000, "2 Patata": -2000, "2 Cebolla": -1000, "2 Lechuga": -250 };
    rec.check("close: stock differs from the untouched shop by exactly what was sold and wasted", sameRecord(difference, expected), JSON.stringify(difference));
    await p.step("Ver la compra de mañana", async () => {
      await p.page.getByRole("link", { name: /Ver la compra/ }).or(p.page.getByRole("button", { name: /Ver la compra/ })).first().click();
      await expect(p.page.getByRole("heading", { name: /^Compra para / })).toBeVisible();
    });
    await p.shot("compra");
    await c.close();
    await p.close();
  },

  async "change-things"() {
    const p = await newPerson("manager", TABLET, { ip: "198.51.100.4" });
    const till = await newPerson("manager-till", TABLET, { ip: "198.51.100.4" });
    await till.context.close();
    const page = p.page;

    await owner(p, "/admin/unloading");
    await p.shot("unloading");
    const row = page.getByRole("row", { name: /Kiwi/ }).or(page.getByRole("article", { name: "Kiwi" })).first();
    const priceBox = row.getByRole("textbox", { name: /Precio/ }).or(row.getByLabel(/Precio/)).first();
    await p.step("type a new price for Kiwi", async () => {
      await priceBox.fill("4,10");
      await priceBox.press("Tab");
    });
    await p.step("publish to the 3 shops", async () => {
      await page.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
      const dialog = page.getByRole("dialog", { name: /^Publicar (en las 3 tiendas|precios)$/ });
      await p.shot("publish-question");
      await dialog.getByRole("button", { name: "Publicar", exact: true }).click();
      await expect(dialog).toBeHidden();
    });
    await p.shot("published");
    await openTill(p, 1);
    await p.step("new Kiwi price on the till", async () => {
      await expect(tile(page, "Kiwi")).toHaveAccessibleName(/4,10/);
    });

    await p.step("ask for a transfer", async () => {
      await page.getByRole("radio", { name: "Otras tiendas" }).click();
      await page.getByRole("button", { name: /pedir traspaso de .+ desde Tienda 3/i }).first().click();
      await page.getByRole("dialog", { name: "Pedir traspaso" }).getByRole("button", { name: "Pedir traspaso" }).click();
      await expect(page.getByRole("dialog").getByText(/enviada|pedido|encargado/i).first()).toBeVisible();
    });
    await p.shot("transfer-asked");
    await p.step("close the transfer dialog", async () => {
      await page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
    await p.shot("transfers-on-till");

    // On a till the owner signs in again for the owner's screens.
    await p.step("from the till to the owner's screens", async () => {
      await page.goto("/login?next=/admin");
      await pin(page, "1234");
      await expect(page.getByRole("heading", { name: /^Traspasos pendientes/ })).toBeVisible();
    });
    const pending = page.getByRole("button", { name: /^Aprobar/ });
    const waiting = await pending.count();
    rec.check("the new transfer request waits for the owner", waiting === 3, `${waiting} pending (2 came with the demo)`);
    await p.step("approve a transfer", async () => {
      await pending.first().click();
      await expect(pending).toHaveCount(waiting - 1);
    });
    await p.shot("approved");

    for (const [feature, shop] of [["Merma", "Tienda 1"], ["Cobro con Bizum", "Tienda 1"], ["Caja de la tienda", "Tienda 3"]]) {
      await owner(p, "/admin/ajustes");
      const toggle = page.getByRole("article", { name: feature, exact: true }).getByRole("switch", { name: shop });
      await p.step(`switch off ${feature} in ${shop}`, async () => {
        await toggle.click();
        const dialog = page.getByRole("dialog");
        await p.shot(`off-${feature}`);
        await dialog.getByRole("button", { name: "Apagar" }).click();
        await expect(toggle).toHaveAttribute("aria-checked", "false");
      });
    }
    await openTill(p, 1);
    await p.shot("till-1-after-switches");
    rec.check("Tienda 1 till offers no Merma and no Bizum any more", (await page.getByRole("radio", { name: "Bizum" }).count()) === 0 && (await page.getByRole("radio", { name: "Merma" }).count()) === 0);
    await p.step("open the switched-off till 3", async () => {
      await page.goto("/pos/3");
      if (new URL(page.url()).pathname === "/login") await pin(page, "5678");
      await expect(page.getByRole("main")).toBeVisible();
    });
    await p.think(1500, 2000);
    await p.shot("till-3-off");
    rec.note(`till 3 switched off shows: ${(await page.getByRole("main").innerText()).replace(/\s+/g, " ").slice(0, 200)}`);
    for (const screen of ["/admin", "/admin/cierre", "/admin/compra"]) {
      await owner(p, screen);
      await p.shot(`with-switches-${screen}`);
    }

    await p.step("Empezar de nuevo", async () => {
      await page.goto("/");
      await page.getByRole("button", { name: /^Empezar de nuevo/ }).click();
      await page.getByRole("dialog", { name: "¿Empezar de nuevo?" }).getByRole("button", { name: "Empezar de nuevo" }).click();
      await expect(page.getByRole("dialog")).toBeHidden();
    });
    await openTill(p, 1);
    rec.check("after Empezar de nuevo: price, switches back", /3,65/.test(await tile(page, "Kiwi").getAttribute("aria-label")) && (await page.getByRole("radio", { name: "Bizum" }).count()) === 1);
    await p.close();
  },

  async "two-tabs"() {
    const p = await newPerson("tabs", TABLET, { ip: "198.51.100.5" });
    const c = await control();
    await openTill(p, 1);
    const second = await p.context.newPage();
    const other = { ...p, page: second };
    await openTill(other, 1);
    // Taking turns, as one person does.
    await p.page.bringToFront();
    await sell(p, [["Naranja", 500]]);
    await second.bringToFront();
    await sell(other, [["Banana", 250]]);
    await p.page.bringToFront();
    await sell(p, [["Kiwi", 250]]);
    await second.waitForTimeout(1500);
    let difference = stockDifference(await inventory(p.page), await inventory(c.page));
    rec.check("two tabs taking turns: all three sales count", sameRecord(difference, { "1 Naranja": -500, "1 Banana": -250, "1 Kiwi": -250 }), JSON.stringify(difference));

    // Both charged in the same instant (documented: one can be lost).
    for (const [tab, product] of [[p.page, "Patata"], [second, "Cebolla"]]) {
      await scaleKey(tab, 1000).click();
      if (!(await tile(tab, product).isVisible())) await tab.getByRole("radio", { name: "Todo" }).click();
      await tile(tab, product).click();
    }
    await Promise.all([p.page.getByRole("button", { name: "Cobrar" }).click(), second.getByRole("button", { name: "Cobrar" }).click()]);
    await expect(p.page.getByText(/^Cobrado /)).toBeVisible();
    await expect(second.getByText(/^Cobrado /)).toBeVisible();
    await p.shot("both-charged-tab1");
    await p.shot("both-charged-tab2", second);
    await p.page.waitForTimeout(12_000); // a poll of each tab
    difference = stockDifference(await inventory(p.page), await inventory(c.page));
    const kept = ["1 Patata", "1 Cebolla"].filter((k) => difference[k] === -1000);
    rec.check("two tabs charged at the same instant: both sales count", kept.length === 2, `kept: ${kept.join(", ") || "none"}; both screens said "Cobrado"`);
    await p.shot("after-poll-tab1");
    await c.close();
    await p.close();
  },

  async "fast-back-reload-offline"() {
    const p = await newPerson("fidgety", PHONE, { ip: "198.51.100.6" });
    const c = await control();
    const page = p.page;
    await page.goto("/");
    await page.getByRole("link", { name: /Tienda 1/ }).first().tap();
    // Taps the PIN button twice before anything happens.
    await p.step("double tap on the demo PIN", async () => {
      await page.getByRole("button", { name: /Entrar con el PIN 5678/ }).dblclick();
      await expect(page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
    });
    await p.step("six fast taps on products", async () => {
      await scaleKey(page, 250).tap();
      for (const product of ["Banana", "Kiwi", "Banana", "Lechuga", "Kiwi", "Banana"]) await tile(page, product).tap();
    });
    await p.shot("fast-taps");
    const notice = await page.getByText(/ya está en el ticket con este peso/).first().innerText().catch(() => null);
    rec.note(`after repeated taps the till says: ${notice ?? "nothing"}`);
    const lines = await page.getByText(/^[1-9]\d* líneas?$/).first().innerText().catch(() => "?");
    rec.note(`six taps in a row (Banana x3, Kiwi x2, Lechuga) gave a ticket of ${lines}`);
    await p.step("double tap on Cobrar", async () => {
      await page.getByRole("button", { name: "Cobrar" }).dblclick();
      await expect(page.getByText(/^Cobrado /).first()).toBeVisible();
    });
    const first = await page.getByText(/^Cobrado /).first().innerText();

    await p.step("back button", async () => {
      await page.goBack();
      await expect(page.locator("main, h1").first()).toBeVisible();
    });
    await p.shot("after-back");
    rec.note(`Back from the till leads to ${new URL(page.url()).pathname}${new URL(page.url()).search}`);
    await p.step("forward again", async () => {
      await page.goForward();
      await expect(page.locator("main, h1").first()).toBeVisible();
    });
    await p.shot("after-forward");

    await openTill(p, 1);
    await scaleKey(page, 500).tap();
    await tile(page, "Banana").tap();
    await p.step("reload with a ticket not yet charged", async () => {
      await page.reload();
      await expect(page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
    });
    await p.shot("after-reload");
    rec.note(`after a reload the unpaid ticket ${(await page.getByRole("button", { name: "Cobrar" }).isEnabled()) ? "is still there" : "is gone"}`);
    if (await page.getByRole("button", { name: "Cobrar" }).isEnabled()) await page.getByRole("button", { name: "Cobrar" }).tap();
    else await sell(p, [["Banana", 500]]);
    await expect(page.getByText(/^Cobrado /).first()).toBeVisible();
    await p.think(1000, 1500);

    // Reload immediately after charging: the answer may not have arrived.
    await scaleKey(page, 1000).tap();
    await tile(page, "Kiwi").tap();
    await page.getByRole("button", { name: "Cobrar" }).tap();
    await p.step("reload right after Cobrar", async () => {
      await page.reload();
      await expect(page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
    });

    await p.context.setOffline(true);
    const offline = [];
    for (const [product, grams] of [["Banana", 250], ["Lechuga", 500]]) offline.push(await sell(p, [[product, grams]]));
    await p.shot("offline-sold");
    await p.step("Otras tiendas while offline", async () => {
      await page.getByRole("radio", { name: "Otras tiendas" }).tap();
      await page.waitForTimeout(400);
    });
    await p.shot("offline-otras");
    await page.getByRole("radio", { name: "Venta" }).tap();
    await p.step("Inicio while offline", async () => {
      await page.getByRole("link", { name: /Inicio/ }).or(page.getByRole("button", { name: /Inicio/ })).first().tap();
      await page.waitForTimeout(2500);
    });
    await p.shot("offline-inicio");
    rec.note(`offline, "Inicio" leads to ${page.url().startsWith("chrome-error") ? "the browser's own no-connection page" : new URL(page.url()).pathname}`);
    await page.goBack().catch(() => undefined);
    await page.waitForTimeout(2000);
    await p.shot("offline-then-back");
    const rescued = await page.getByRole("button", { name: /€\/kg/ }).first().isVisible().catch(() => false);
    rec.note(`offline, Back after "Inicio" ${rescued ? "brings the till back" : "does not bring the till back"}`);
    await p.context.setOffline(false);
    await p.step("back online, till again", async () => {
      await page.goto("/pos/1");
      await expect(page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
    });
    await page.waitForTimeout(5000);
    await p.shot("online-again");
    const difference = stockDifference(await inventory(page), await inventory(c.page));
    // The till adds a product once per weighing, so the six taps made three lines of 250 g.
    const want = { "1 Banana": -250 - 500 - 250, "1 Kiwi": -250 - 1000, "1 Lechuga": -250 - 500 };
    rec.check("fast taps, reloads and offline: every charged ticket counts once", sameRecord(difference, want), `got ${JSON.stringify(difference)} want ${JSON.stringify(want)}; first ticket ${first}`);
    await c.close();
    await p.close();
  },
};

const wanted = process.argv.slice(2);
try {
  for (const [name, run] of Object.entries(journeys)) {
    if (wanted.length && !wanted.includes(name)) continue;
    console.log(`--- ${name}`);
    try {
      await run();
    } catch (err) {
      rec.check(`journey ${name} reaches its end`, false, err.message.slice(0, 600));
    }
  }
} finally {
  await browser.close();
  server.stop();
  const log = fs.readFileSync(server.log, "utf8").split("\n").filter((l) => /"level":"(warn|error)"|\bError\b/.test(l));
  rec.serverProblems = log.slice(0, 40);
  fs.writeFileSync(path.join(out, "journeys.json"), JSON.stringify(rec, null, 2));
}
console.log("\nsteps over 1 s:");
console.table(rec.steps.filter((s) => s.ms > 1000));
console.log("problems:", JSON.stringify(rec.problems, null, 1).slice(0, 5000));
console.log("server log problems:", rec.serverProblems.length, rec.serverProblems.slice(0, 5));
console.log(`${rec.checks.filter((c) => c.pass).length}/${rec.checks.length} checks passed, ${rec.steps.length} steps`);
