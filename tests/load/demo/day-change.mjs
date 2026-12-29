// Does yesterday's closing screen stay the same once the next trading day has begun?
// Three visitors: one changes nothing, one sells once, one publishes the delivery.   node tests/load/demo/day-change.mjs
import { tmpdir } from "node:os";
import path from "node:path";
import { serverClock } from "./clock.mjs";
import { startDemo } from "./server.mjs";
import { expect, launch, openTill, owner, person, recorder, sell, TABLET } from "./kit.mjs";

const out = path.resolve(process.env.LOAD_OUT ?? path.join(tmpdir(), "huerta-demo-day-change"));
const rec = recorder(out);
const clock = serverClock(out);
const madrid = (day, time) => new Date(`${day}T${time}:00+01:00`);
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const server = await startDemo(Number(process.env.LOAD_PORT ?? 3200), { LOAD_CLOCK_FILE: clock.file }, clock.preload);
const browser = await launch();

async function figures(p) {
  await owner(p, "/admin/cierre");
  await p.page.goto(`/admin/cierre?dia=${today}`);
  await expect(p.page.getByRole("heading", { name: /^Cierre del / })).toBeVisible();
  await expect(p.page.getByText(/^Cargando/)).toHaveCount(0);
  const text = (await p.page.getByRole("main").innerText()).replace(/\s+/g, " ");
  const number = (label) => new RegExp(`${label} (?:\\S+ )??(?:más |menos |igual a )?([\\d.]+,\\d{2,3})`).exec(text)?.[1];
  return { ventas: number("Ventas"), vendidoKg: number("Vendido"), queda: number("Queda"), mermaKg: number("Merma"), head: text.slice(0, 1) };
}

try {
  await clock.set(madrid(today, "23:30"));
  const people = [];
  for (const [who, act] of [
    ["untouched", async () => undefined],
    ["one-sale", async (p) => {
      await openTill(p, 1);
      await sell(p, [["Naranja", 2000]]);
    }],
    ["published", async (p) => {
      await owner(p, "/admin/unloading");
      await p.page.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
      await p.page.getByRole("dialog").getByRole("button", { name: "Publicar", exact: true }).click();
      await expect(p.page.getByRole("dialog")).toHaveCount(0);
    }],
  ]) {
    const p = await person(browser, rec, who, server.url, TABLET, { ip: `198.51.100.${20 + people.length}` });
    await p.context.clock.install({ time: madrid(today, "23:30") });
    await act(p);
    people.push({ p, evening: await figures(p) });
  }
  await clock.set(madrid(tomorrow, "09:30"));
  for (const { p, evening } of people) {
    await p.context.clock.setSystemTime(madrid(tomorrow, "09:30"));
    const morning = await figures(p);
    await p.shot("morning");
    rec.check(`${p.who}: ${today} reads the same the next morning`, JSON.stringify(evening) === JSON.stringify(morning), `evening ${JSON.stringify(evening)} morning ${JSON.stringify(morning)}`);
  }
} finally {
  await browser.close();
  server.stop();
}
