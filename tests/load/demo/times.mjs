// Public demo: somebody who comes back after an hour, somebody across midnight and the next opening.
// The server's clock and the browser's are moved together.   node tests/load/demo/times.mjs
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { serverClock } from "./clock.mjs";
import { startDemo } from "./server.mjs";
import { closingTakings, expect, launch, money, openTill, owner, person, recorder, sell, TABLET, tile } from "./kit.mjs";

const out = path.resolve(process.env.LOAD_OUT ?? path.join(tmpdir(), "huerta-demo-times"));
const rec = recorder(out);
const clock = serverClock(out);
const madrid = (day, time) => new Date(`${day}T${time}:00+01:00`); // winter time
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const server = await startDemo(Number(process.env.LOAD_PORT ?? 3200), { LOAD_CLOCK_FILE: clock.file }, clock.preload);
const browser = await launch();

async function visitor(who, at, ip) {
  await clock.set(at);
  const p = await person(browser, rec, who, server.url, TABLET, { ip });
  await p.context.clock.install({ time: at });
  p.jump = async (to) => {
    await clock.set(to);
    await p.context.clock.setSystemTime(to);
  };
  return p;
}
const screenText = async (page) => (await page.getByRole("main").innerText()).replace(/\s+/g, " ");

try {
  // ---- back after an hour, the till left open ----
  {
    const p = await visitor("hour", madrid(today, "11:00"), "198.51.100.11");
    await openTill(p, 1);
    await sell(p, [["Naranja", 1000], ["Kiwi", 500]]);
    await owner(p, "/admin/ajustes");
    const merma = p.page.getByRole("article", { name: "Merma", exact: true }).getByRole("switch", { name: "Tienda 2" });
    await merma.click();
    await p.page.getByRole("dialog").getByRole("button", { name: "Apagar" }).click();
    await expect(merma).toHaveAttribute("aria-checked", "false");
    const takings = await closingTakings(p);
    await openTill(p, 1);
    await p.jump(madrid(today, "12:05"));
    await p.context.clock.fastForward("01:05:00");
    await p.page.waitForTimeout(3000);
    await p.shot("till-an-hour-later");
    await p.step("first sale an hour later", async () => undefined);
    const later = await sell(p, [["Banana", 500]]);
    const takings2 = await closingTakings(p);
    rec.check("an hour later: the till sells without signing in again, takings grew", takings2 >= takings + later, `${money(takings)} then ${money(takings2)}, own sale ${money(later)}`);
    await owner(p, "/admin/ajustes");
    rec.check("an hour later: the switch is still off", (await merma.getAttribute("aria-checked")) === "false");
    await p.close();
  }

  // ---- across midnight, and into the next opening ----
  {
    const p = await visitor("midnight", madrid(today, "23:52"), "198.51.100.12");
    await openTill(p, 1);
    const before = await closingTakings(p);
    await openTill(p, 1);
    const cents = await sell(p, [["Naranja", 2000]]);
    await owner(p, "/admin/unloading");
    await p.shot("unloading-2352");
    rec.note(`23:52 Descarga: ${(await screenText(p.page)).slice(0, 500)}`);
    const row = p.page.getByRole("row", { name: /Kiwi/ }).or(p.page.getByRole("article", { name: "Kiwi" })).first();
    const box = row.getByRole("textbox", { name: /Precio/ }).or(row.getByLabel(/Precio/)).first();
    await box.fill("4,10");
    await box.press("Tab");
    await p.page.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
    await p.page.getByRole("dialog").getByRole("button", { name: "Publicar", exact: true }).click();
    await expect(p.page.getByRole("dialog")).toHaveCount(0);
    const evening = await closingTakings(p);
    rec.check("23:52: a sale made late in the evening is in today's close", evening - before === cents, `${money(before)} then ${money(evening)}, sale ${money(cents)}`);
    await openTill(p, 1);

    await p.jump(madrid(tomorrow, "00:05"));
    await p.page.waitForTimeout(10_000);
    await p.shot("till-after-midnight");
    const afterMidnight = await sell(p, [["Banana", 500]]);
    await owner(p, "/admin");
    await p.shot("resumen-0005");
    rec.note(`00:05 Resumen: ${(await screenText(p.page)).slice(0, 260)}`);
    await owner(p, "/admin/cierre");
    await p.shot("cierre-0005");
    rec.note(`00:05 Cierre opens on: ${(await screenText(p.page)).slice(0, 260)}`);
    await p.page.goto(`/admin/cierre?dia=${today}`);
    await expect(p.page.getByRole("heading", { name: /^Cierre del / })).toBeVisible();
    const yesterdays = await closingTakings({ ...p, step: async () => undefined, page: p.page }).catch(() => null);
    await p.page.goto(`/admin/cierre?dia=${today}`);
    const match = /Ventas = (?:igual a )?([\d.]+,\d{2}) €/.exec(await screenText(p.page));
    rec.check("00:05: yesterday's close keeps the evening's takings", match && match[1].replace(/\./g, "").replace(",", ".") * 100 === evening, `was ${money(evening)}, now ${match?.[1]} (${yesterdays ?? "-"})`);
    await owner(p, "/admin/compra");
    await p.shot("compra-0005");
    rec.note(`00:05 Compra: ${(await screenText(p.page)).slice(0, 200)}`);

    await p.jump(madrid(tomorrow, "09:30"));
    await p.page.waitForTimeout(3000);
    await p.step("first page after the next opening (new trading day)", async () => {
      await p.page.goto("/pos/1");
      await expect(p.page.getByRole("button", { name: /€\/kg/ }).first()).toBeVisible();
    });
    await p.shot("till-next-morning");
    rec.check("next morning: the published price is still the visitor's", /4,10/.test(await tile(p.page, "Kiwi").getAttribute("aria-label")));
    await owner(p, "/admin/unloading");
    await p.shot("unloading-next-morning");
    rec.note(`next morning Descarga: ${(await screenText(p.page)).slice(0, 300)}`);
    await owner(p, "/admin/cierre");
    await p.page.goto(`/admin/cierre?dia=${today}`);
    await expect(p.page.getByRole("heading", { name: /^Cierre del / })).toBeVisible();
    const next = /Ventas = (?:igual a )?([\d.]+,\d{2}) €/.exec(await screenText(p.page));
    rec.check("next morning: the day before still shows the same takings", next && Math.round(next[1].replace(/\./g, "").replace(",", ".") * 100) === evening, `was ${money(evening)}, now ${next?.[1]}`);
    await p.shot("cierre-day-before-next-morning");
    await openTill(p, 1);
    const morningSale = await sell(p, [["Naranja", 500]]);
    rec.note(`next morning a sale of ${money(morningSale)} € goes through; after-midnight sale was ${money(afterMidnight)} €`);
    await p.close();
  }
} catch (err) {
  rec.check("the time journeys reach their end", false, err.message.slice(0, 600));
} finally {
  await browser.close();
  server.stop();
  rec.serverProblems = fs.readFileSync(server.log, "utf8").split("\n").filter((l) => /"level":"(warn|error)"|\bError\b/.test(l)).slice(0, 30);
  fs.writeFileSync(path.join(out, "times.json"), JSON.stringify(rec, null, 2));
}
console.table(rec.steps.filter((s) => s.ms > 1000));
console.log("problems:", JSON.stringify(rec.problems).slice(0, 2000));
console.log("server log problems:", rec.serverProblems.length, rec.serverProblems.slice(0, 5));
