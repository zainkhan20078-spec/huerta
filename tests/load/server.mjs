// Starts the app's demo backend (next dev, PGlite) with throwaway secrets, or points at one that is already running.
// Settings (all optional), see run.mjs for the list.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { createWriteStream, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** The harness writes sales and moves stock, so it only ever talks to this machine. */
function localUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !url.port) {
    throw new Error("LOAD_BASE_URL must be http://localhost:<port> (or 127.0.0.1 / [::1])");
  }
  return url;
}

const base = localUrl(process.env.LOAD_BASE_URL ?? "http://localhost:3200");
export const ORIGIN = base.origin;
export const PORT = Number(base.port);
export const SERVICE_KEY = process.env.LOAD_SERVICE_KEY ?? "demo-service-role-key";
export const EXTERNAL = process.env.LOAD_EXTERNAL_SERVER === "1";
/** The harness's own checkout (Playwright, e2e helpers) and the app under test (server, action manifest). */
export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const APP = path.resolve(process.env.LOAD_APP_DIR ?? ROOT);

const WRONG = ["0000", "1111", "2222"];

/** PINs and secrets: from LOAD_* or random. 0000/1111/2222 stay free for the wrong-PIN tests. */
export function makeEnv() {
  const pin = () => String(randomInt(3000, 10000));
  if (EXTERNAL && !(process.env.LOAD_OWNER_PIN && process.env.LOAD_STAFF_PIN)) throw new Error("LOAD_EXTERNAL_SERVER=1 needs LOAD_OWNER_PIN and LOAD_STAFF_PIN, the running server's PINs");
  const ownerPin = process.env.LOAD_OWNER_PIN ?? pin();
  let staffPin = process.env.LOAD_STAFF_PIN ?? pin();
  while (!process.env.LOAD_STAFF_PIN && staffPin === ownerPin) staffPin = pin();
  if (ownerPin === staffPin || [ownerPin, staffPin].some((p) => !/^\d{4}$/.test(p) || WRONG.includes(p))) throw new Error("PINs must be two different 4-digit numbers, not 0000, 1111 or 2222");
  // Inherit nothing that could reach a remote service.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(GEMINI_|TELEGRAM_|TWILIO_|SUPABASE_|NEXT_PUBLIC_|VERCEL|INTERNAL_API|BOT_|OWNER_|STAFF_|AUTH_|CRON_|PUBLIC_BASE|DEMO_)/i.test(k)),
  );
  return {
    ...inherited,
    DEMO_MODE: "1",
    NEXT_PUBLIC_SUPABASE_URL: `${ORIGIN}/api/demo-supabase`,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "demo-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    OWNER_PIN: ownerPin,
    STAFF_PIN: staffPin,
    AUTH_SECRET: process.env.LOAD_AUTH_SECRET ?? randomBytes(32).toString("hex"),
    CRON_SECRET: process.env.LOAD_CRON_SECRET ?? randomBytes(24).toString("hex"),
    DEMO_DATA_DIR: process.env.LOAD_DATA_DIR ?? (EXTERNAL ? "" : mkdtempSync(path.join(tmpdir(), "huerta-load-"))),
    LOAD_BASE_URL: ORIGIN,
    LOAD_SERVICE_KEY: SERVICE_KEY,
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

export async function startServer(env, logFile) {
  const envFile = [".env", ".env.local", ".env.development", ".env.development.local"].find((name) => existsSync(path.join(APP, name)));
  if (envFile) throw new Error(`${envFile} exists in the app folder; refusing to run so that its values are never loaded`);
  const busy = await fetch(ORIGIN).then(() => true, () => false);
  if (busy) throw new Error(`something already listens on port ${PORT}`);
  const child = spawn(process.execPath, [path.join(APP, "node_modules/next/dist/bin/next"), "dev", "--port", String(PORT)], { cwd: APP, env, stdio: ["ignore", "pipe", "pipe"] });
  const out = createWriteStream(logFile);
  child.stdout.pipe(out);
  child.stderr.pipe(out);
  const until = Date.now() + 180_000;
  while (Date.now() < until) {
    if (await fetch(`${ORIGIN}/api/health`).then((r) => r.ok, () => false)) return child;
    if (child.exitCode !== null) throw new Error(`next dev exited ${child.exitCode}; see ${logFile}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  stopServer(child);
  throw new Error(`server not healthy; see ${logFile}`);
}

export function stopServer(child) {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}
