#!/usr/bin/env node
/**
 * Are the holidays of the next three months known? The buying advice and the public demo follow
 * public.calendar_events, which somebody has to extend every autumn (docs/DATABASE.md, "Holiday calendar").
 *
 *   node scripts/check-calendar.mjs            warns and never fails: the last step of `npm run check`
 *   node scripts/check-calendar.mjs --strict   fails: the weekly job (.github/workflows/calendar.yml)
 *
 * Apart from the check on purpose: an urgent fix in autumn must not have to wait for a calendar.
 * `--today 2027-10-01` asks as if it were that day.
 */
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { CALENDAR_NOTICE_DAYS, calendarDaysLeft } from "../src/lib/forecast/calendar-end.mjs";
import { schemaScripts } from "./lib/schema.mjs";

/**
 * @param {string} last the last day with an event, "YYYY-MM-DD"
 * @param {string} today "YYYY-MM-DD"
 * @returns {{ ok: boolean; title: string; text: string }}
 */
export function calendarReport(last, today) {
  const left = calendarDaysLeft(last, today);
  if (left >= CALENDAR_NOTICE_DAYS) return { ok: true, title: "", text: `Holiday calendar: known until ${last}, ${left} days ahead.` };
  const year = Number(last.slice(0, 4)) + 1;
  const title = left >= 0 ? `The holiday calendar ends on ${last}, in ${left} days` : `The holiday calendar ended on ${last}`;
  return {
    ok: false,
    title,
    text: `${title}. Add the holidays of ${year}:
  1. Look them up: Aragón's list for ${year} (BOA, published in autumn) and Zaragoza's two local holidays (city council).
  2. Add them in a new migration, for example supabase/migrations/${year - 1}1201000000_calendar_${year}.sql.
     How: docs/DATABASE.md, "Holiday calendar".
  3. Run \`supabase db push\`, then deploy the shop and the public demo again.
Until then the buying advice does not know the fiestas of ${year}, and the public demo trades on holidays.`,
  };
}

async function lastDay() {
  const db = await PGlite.create();
  try {
    for (const script of schemaScripts(join(dirname(fileURLToPath(import.meta.url)), ".."))) await db.exec(script.sql);
    const { rows } = await db.query("select max(event_date)::text as last from public.calendar_events");
    return /** @type {{ last: string }} */ (rows[0]).last;
  } finally {
    await db.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const strict = process.argv.includes("--strict");
  const asked = process.argv.indexOf("--today");
  const report = calendarReport(await lastDay(), asked < 0 ? new Date().toISOString().slice(0, 10) : process.argv[asked + 1]);
  if (report.ok) console.log(report.text);
  else {
    const line = "=".repeat(100);
    console.log(`\n${line}\n${strict ? "" : "WARNING. "}${report.text}\n${line}`);
    // Shown at the top of the run on GitHub.
    if (process.env.GITHUB_ACTIONS) console.log(`::${strict ? "error" : "warning"} title=Holiday calendar::${report.text.replaceAll("\n", "%0A")}`);
    if (strict) process.exitCode = 1;
  }
}
