import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test as base } from "../support/fixtures";
import { DEMO_SERVERS, problemsLogged } from "./servers";

const PORT = DEMO_SERVERS[DEMO_SERVERS.length - 1].port + 1;
const LOG = `.next/public-demo-${PORT}.log`;
/** How many milliseconds later than now the server lives (tests/load/demo/clock.cjs reads it). */
const CLOCK = path.resolve(".next/moment.txt");

/**
 * `test` with a server of its own that lives at `moment` ("2026-12-31T18:00:00+01:00"), so that a
 * test meets the days that come up rarely. It fails if that server has logged a problem: a page
 * that cannot be drawn says so there, whatever the visitor sees.
 */
export const test = base.extend<{ moment: string }>({
  moment: ["", { option: true }],
  baseURL: async ({ moment }, use) => {
    // Date.now() here may be the suite's night clock; the server below lives by the real one, plus this.
    writeFileSync(CLOCK, String(Date.parse(moment) - (Date.now() - Number(process.env.E2E_CLOCK_MS ?? 0))));
    const log = openSync(LOG, "w");
    // The server itself and not scripts/serve-public-demo.mjs: on Windows, stopping that script leaves its server running.
    const server = spawn(process.execPath, ["--require", path.resolve("tests/load/demo/clock.cjs"), ".next/standalone/server.js"], {
      env: { ...process.env, LOAD_CLOCK_FILE: CLOCK, PORT: String(PORT), HOSTNAME: "localhost" },
      stdio: ["ignore", log, log],
    });
    const stopped = once(server, "exit");
    const url = `http://localhost:${PORT}`;
    try {
      await expect.poll(() => fetch(`${url}/api/health`).then((answer) => answer.status, () => 0), { timeout: 60_000 }).toBe(200);
      await use(url);
    } finally {
      server.kill();
      await stopped;
      closeSync(log);
    }
    expect(problemsLogged(LOG), "problems logged by the server").toEqual([]);
  },
});

export { expect };
