// Multi-user simulation against the local demo backend:  node tests/load/run.mjs
// Environment, all optional:
//   LOAD_BASE_URL         server to start or use (default http://localhost:3200; local addresses only)
//   LOAD_APP_DIR          checkout of the app to test (default: the one holding this harness)
//   LOAD_EXTERNAL_SERVER  1 = a demo server is already running at LOAD_BASE_URL from LOAD_APP_DIR (needs the two PINs)
//   LOAD_OWNER_PIN, LOAD_STAFF_PIN, LOAD_AUTH_SECRET, LOAD_CRON_SECRET  default: random
//   LOAD_SERVICE_KEY      demo service key (default demo-service-role-key)
//   LOAD_DATA_DIR         DEMO_DATA_DIR to use and keep (default: a temporary one, removed afterwards)
//   BURST                 virtual users per burst (default "150,500"); LOAD_OUT  folder for logs and results
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { check, checks, Client, findings, latencyTable, table, toCents } from "./lib.mjs";
import { baseline, burst, checkDay, edgeCases, mixedDay, newBook, signIn, verify, wrongPins } from "./scenarios.mjs";
import { APP, EXTERNAL, makeEnv, ORIGIN, ROOT, startServer, stopServer } from "./server.mjs";

const out = path.resolve(process.env.LOAD_OUT ?? path.join(tmpdir(), "huerta-load-out"));
mkdirSync(out, { recursive: true });
const browserSales = path.join(out, "browser-sales.txt");
rmSync(browserSales, { force: true });

function playwright(env) {
  const child = spawn(process.execPath, [path.join(ROOT, "node_modules/@playwright/test/cli.js"), "test", "-c", "tests/load/playwright.config.ts"], {
    cwd: ROOT,
    env: { ...env, LOAD_OUT: path.join(out, "playwright"), FORCE_COLOR: "0" },
  });
  let text = "";
  child.stdout.on("data", (d) => (text += d));
  child.stderr.on("data", (d) => (text += d));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, text })));
}

/** The dashboard's "today" figures against the sales table. */
async function dashboardMatches(owner) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" });
  const day = today.format(new Date());
  const perShop = [1, 2, 3].map(() => ({ cents: 0, tickets: 0 }));
  for (const s of await table("sales")) {
    if (today.format(new Date(s.created_at)) !== day) continue;
    perShop[s.shop_id - 1].cents += toCents(s.total_amount);
    perShop[s.shop_id - 1].tickets += 1;
  }
  const html = (await owner.request("page /admin", "/admin")).text.replace(/<!--.*?-->/g, "");
  const euros = (c) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", useGrouping: true }).format(c / 100);
  const shown = perShop.map((s) => html.includes(euros(s.cents)));
  check("owner dashboard shows today's money per shop as the sales table has it", shown.every(Boolean), perShop.map((s, i) => `shop ${i + 1}: ${euros(s.cents)} / ${s.tickets} tickets ${shown[i] ? "found" : "NOT found"}`).join("; "));
}

const env = makeEnv();
rmSync(path.join(out, "server.log"), { force: true });
const server = EXTERNAL ? null : await startServer(env, path.join(out, "server.log"));
const commit = spawnSync("git", ["-C", APP, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).stdout?.trim();
const report = { startedAt: new Date().toISOString(), commit, baseUrl: ORIGIN };
console.log(`testing commit ${commit} at ${ORIGIN}`);
try {
  const actors = await signIn(env);
  const before = await baseline();
  const book = newBook();

  console.log("--- mixed day: tills, offline tills, stock staff, owner, browsers, 5 real browser sessions");
  const screens = playwright(env);
  const day = await mixedDay(book, actors);
  const ui = await screens;
  console.log(ui.text);
  check("browser sessions (offline sync, lost answer, two tabs, double tap, PIN)", ui.code === 0, `exit ${ui.code}`);
  checkDay(book, day);
  await edgeCases(book, actors);
  const externalSaleIds = existsSync(browserSales) ? readFileSync(browserSales, "utf8").split("\n").filter(Boolean) : [];
  const extra = { externalSaleIds, browser: true };
  report.day = { ...(await verify("day", book, before, actors, extra)), httpSales: book.sales.size, browserSales: new Set(externalSaleIds).size, duplicateSends: book.duplicateSends, writeOffs: book.spoilage.size, transfers: book.transfers.size, publishes: day.publishResults.length };
  await dashboardMatches(actors.owner);
  report.dayLatency = latencyTable();

  console.log("--- wrong PINs");
  await wrongPins(env, book, actors, new Client().ip);

  report.bursts = [];
  for (const users of (process.env.BURST ?? "150,500").split(",").map(Number)) {
    console.log(`--- burst: ${users} users at once`);
    const result = await burst(book, actors, users);
    report.bursts.push(result);
    console.log(JSON.stringify({ ...result, latency: undefined }));
    console.table(result.latency);
    await verify(`after burst ${users}`, book, before, actors, extra);
    await dashboardMatches(actors.owner);
  }

} finally {
  if (server) stopServer(server);
  report.checks = checks;
  report.notes = findings;
  const log = server ? readFileSync(path.join(out, "server.log"), "utf8") : "";
  report.serverErrorEvents = {};
  for (const [, event] of log.matchAll(/"level":"error","event":"([^"]+)"/g)) report.serverErrorEvents[event] = (report.serverErrorEvents[event] ?? 0) + 1;
  writeFileSync(path.join(out, "report.json"), JSON.stringify(report, null, 2));
  if (!EXTERNAL && !process.env.LOAD_DATA_DIR) rmSync(env.DEMO_DATA_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
console.log("\nday:", JSON.stringify(report.day));
console.table(report.dayLatency);
console.log("server error log events:", JSON.stringify(report.serverErrorEvents));
console.log(`${checks.filter((c) => c.pass).length}/${checks.length} checks passed; report ${path.join(out, "report.json")}`);
process.exitCode = checks.every((c) => c.pass) ? 0 : 1;
