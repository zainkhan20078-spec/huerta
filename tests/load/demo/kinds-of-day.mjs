// Every screen on every kind of day: the browser suites only ever see today. The public demo's production build runs on a
// moved clock, a visitor asks for each screen, and any screen that fails to be drawn is named. A second visitor's shops
// rest on Sundays, and a third has every till switched off.
//   PUBLIC_DEMO=1 npm run build; node tests/load/demo/kinds-of-day.mjs      LOAD_PORT, LOAD_BASE_URL=http://localhost:<port>
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { serverClock } from "./clock.mjs";
import { ROOT, startDemo } from "./server.mjs";

process.env.LOAD_MANIFEST = path.join(ROOT, ".next/server/server-reference-manifest.json");
const { Client } = await import("../lib.mjs");

/** In order: a server only moves on. Madrid time; what makes the moment special. */
const MOMENTS = [
  ["2026-12-29T12:00:00+01:00", "an ordinary Tuesday"],
  ["2026-12-31T08:00:00+01:00", "before opening, the day before a closed day"],
  ["2026-12-31T12:00:00+01:00", "the day before a closed day"],
  ["2026-12-31T22:00:00+01:00", "closed for the night, and tomorrow too"],
  ["2027-01-01T12:00:00+01:00", "a closed day"],
  ["2027-01-02T12:00:00+01:00", "the day after it, a Saturday"],
  ["2027-01-03T12:00:00+01:00", "a Sunday"],
  ["2027-01-05T18:00:00+01:00", "the eve of Reyes"],
  ["2027-02-28T12:00:00+01:00", "the last day of a month and of a season"],
  ["2027-03-01T10:00:00+01:00", "the first day of a month"],
  ["2027-03-24T12:00:00+01:00", "before two closed days together"],
  ["2027-03-25T12:00:00+01:00", "the first of them"],
  ["2027-03-27T22:30:00+01:00", "the night the clocks go forward"],
  ["2027-03-28T12:00:00+02:00", "the Sunday they went forward"],
  ["2027-08-14T12:00:00+02:00", "a Saturday before a Sunday and a holiday"],
  ["2027-10-09T12:00:00+02:00", "in the fiestas"],
  ["2027-10-11T12:00:00+02:00", "the day before their closed day"],
  ["2027-10-31T12:00:00+01:00", "the Sunday the clocks went back"],
  ["2027-12-24T19:00:00+01:00", "Christmas Eve"],
  ["2027-12-27T12:00:00+01:00", "the last week of the known calendar"],
  ["2027-12-31T12:00:00+01:00", "its last day"],
  ["2028-01-03T12:00:00+01:00", "after its end"],
];
const madridDay = (at, plus = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date(new Date(at).getTime() + plus * 86_400_000));

const clock = serverClock(tmpdir());
const server = await startDemo(Number(process.env.LOAD_PORT ?? 3200), { LOAD_CLOCK_FILE: clock.file }, clock.preload);
const logged = () => readFileSync(server.log, "utf8").split("\n").filter((l) => /"level":"error"/.test(l));
const failures = new Map();
let asked = 0;
try {
  for (const [at, what] of MOMENTS) {
    await clock.set(at);
    const visitors = { "as it comes": new Client(), "rests on Sundays": new Client(), "no till": new Client() };
    for (const c of Object.values(visitors)) if (!(await c.login("1234", "/admin")).ok) throw new Error(`no sign-in at ${at}`);
    const rest = await visitors["rests on Sundays"].action("rest", "saveClosingDays", "/admin/ajustes", { shops: [1, 2, 3].map((shop_id) => ({ shop_id, weekdays: [0] })) });
    const off = await visitors["no till"].action("off", "changeFeatureSwitches", "/admin/ajustes", { expected_revision: 0, changes: [1, 2, 3].map((shop_id) => ({ key: "till", shop_id, enabled: false })) });
    if (!rest.ok || !off.ok) throw new Error(`could not set the visitors up at ${at}: ${JSON.stringify([rest, off]).slice(0, 300)}`);
    const pages = ["/", "/login?next=%2Fadmin", "/admin", "/admin/unloading", "/admin/ajustes", "/pos/1", "/pos/3", "/admin/cierre", ...[-7, -1].map((d) => `/admin/cierre?dia=${madridDay(at, d)}`), "/admin/compra", ...[0, 1, 2, 3, 4, 5].map((d) => `/admin/compra?dia=${madridDay(at, d)}`)];
    for (const [who, c] of Object.entries(visitors)) {
      for (const page of pages) {
        const before = logged().length;
        const { status, text } = await c.request("page", page);
        asked++;
        const errors = logged().slice(before);
        const bad = status !== 200 ? `HTTP ${status}` : errors.length > 0 ? (JSON.parse(errors[0]).err?.message ?? errors[0]).slice(0, 170) : /No se ha(n)? podido/.test(text) ? "says that it could not be drawn" : null;
        if (bad) failures.set(`${page.replace(/\?dia=.*/, "?dia=…")} | ${bad}`, [...(failures.get(`${page.replace(/\?dia=.*/, "?dia=…")} | ${bad}`) ?? []), `${at.slice(0, 16)} (${what}; ${who})`]);
      }
    }
  }
} finally {
  server.stop();
}
for (const [what, when] of failures) console.log(`FAIL  ${what}\n      ${when.length} times: ${when.slice(0, 4).join("; ")}${when.length > 4 ? "; …" : ""}`);
console.log(`${asked} screens asked for on ${MOMENTS.length} moments, ${[...failures.values()].flat().length} failed`);
process.exit(failures.size > 0 ? 1 : 0);
