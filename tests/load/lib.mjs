// HTTP client, server-action caller, ledger reader, latency stats and checks.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { APP, ORIGIN, SERVICE_KEY } from "./server.mjs";

export const samples = []; // { label, ms, status }
let ipCounter = 0;
export const newIp = () => `10.${(++ipCounter >> 16) & 255}.${(ipCounter >> 8) & 255}.${ipCounter & 255}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const rand = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
export const pick = (list) => list[rand(0, list.length - 1)];

/** One browser: its own cookies and its own client IP (X-Forwarded-For). */
export class Client {
  constructor(ip = newIp()) {
    this.ip = ip;
    this.jar = new Map();
  }

  async request(label, url, { method = "GET", headers = {}, body } = {}) {
    const started = performance.now();
    let status = 0;
    let text = "";
    let response = null;
    try {
      response = await fetch(ORIGIN + url, {
        method,
        body,
        redirect: "manual",
        headers: { "x-forwarded-for": this.ip, cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "), ...headers },
        signal: AbortSignal.timeout(120_000),
      });
      status = response.status;
      text = await response.text();
      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(";");
        const at = pair.indexOf("=");
        this.jar.set(pair.slice(0, at), pair.slice(at + 1));
      }
    } catch (err) {
      text = String(err?.cause?.code ?? err);
    }
    samples.push({ label, ms: performance.now() - started, status, error: status === 0 ? text.slice(0, 60) : undefined });
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // pages and action answers are not JSON
    }
    return { status, text, json };
  }

  post(label, url, payload) {
    return this.request(label, url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  }

  /** Calls a server action exactly as the screen does. Returns the ActionResult ({ ok, data | error }). */
  async action(label, name, page, input) {
    const res = await this.request(label, page, {
      method: "POST",
      headers: { "next-action": actionId(name), accept: "text/x-component", "content-type": "text/plain;charset=UTF-8", origin: ORIGIN },
      body: JSON.stringify([input]),
    });
    for (const line of res.text.split("\n")) {
      const match = /^[0-9a-f]+:(\{.*\})$/.exec(line);
      if (!match) continue;
      try {
        const value = JSON.parse(match[1]);
        if (typeof value.ok === "boolean") return value;
      } catch {
        // not the result row
      }
    }
    return { ok: false, error: { code: `HTTP_${res.status}`, message: res.text.slice(0, 200) } };
  }

  async login(pin, next) {
    const page = next ? `/login?next=${encodeURIComponent(next)}` : "/login";
    return this.action("login", "loginWithPin", page, { pin, next });
  }
}

let manifest = null;
export function actionId(name) {
  const find = () => Object.entries(manifest?.node ?? {}).find(([, v]) => v.exportedName === name)?.[0];
  if (!find()) manifest = JSON.parse(readFileSync(process.env.LOAD_MANIFEST ?? path.join(APP, ".next/dev/server/server-reference-manifest.json"), "utf8"));
  const id = find();
  if (!id) throw new Error(`server action ${name} is not compiled yet`);
  return id;
}

/** Ground truth: whole tables through the demo backend's REST API with the service key. Retries while the server recovers. */
export async function table(name, order = "id") {
  const rows = [];
  let failures = 0;
  for (;;) {
    let problem;
    try {
      const res = await fetch(`${ORIGIN}/api/demo-supabase/rest/v1/${name}?select=*&order=${order}&limit=1000&offset=${rows.length}`, {
        headers: { apikey: SERVICE_KEY },
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) {
        const page = await res.json();
        rows.push(...page);
        if (page.length < 1000) return rows;
        continue;
      }
      problem = `HTTP ${res.status}`;
    } catch (err) {
      problem = String(err?.cause?.code ?? err);
    }
    if (++failures > 20) throw new Error(`reading ${name}: ${problem}`);
    await sleep(5000);
  }
}

/** Waits until /api/health answers 200 (the server has worked off its queue). */
export async function healthy(limitMs = 300_000) {
  const until = Date.now() + limitMs;
  while (Date.now() < until) {
    if (await fetch(`${ORIGIN}/api/health`, { signal: AbortSignal.timeout(20_000) }).then((r) => r.ok, () => false)) return true;
    await sleep(3000);
  }
  return false;
}

export const checks = []; // { name, pass, detail }
export function check(name, pass, detail = "") {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
export const findings = [];
export function note(text) {
  findings.push(text);
  console.log(`NOTE  ${text}`);
}

/** Line total in whole cents, half up, in integer arithmetic (independent of the app and the SQL). */
export const lineCents = (grams, centsPerKg) => Math.floor((grams * centsPerKg + 500) / 1000);
export const toCents = (euros) => Math.round(Number(euros) * 100);
export const uuid = randomUUID;

export function latencyTable(from = 0) {
  const groups = new Map();
  for (const s of samples.slice(from)) {
    if (!groups.has(s.label)) groups.set(s.label, []);
    groups.get(s.label).push(s);
  }
  const out = {};
  for (const [label, list] of [...groups].sort()) {
    const ms = list.map((s) => s.ms).sort((a, b) => a - b);
    const q = (p) => Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]);
    const statuses = {};
    for (const s of list) statuses[s.status] = (statuses[s.status] ?? 0) + 1;
    out[label] = { n: list.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: Math.round(ms.at(-1)), statuses: JSON.stringify(statuses) };
  }
  return out;
}

/** Runs `tasks` with at most `width` in flight. */
export async function pool(width, tasks) {
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < tasks.length) await tasks[next++]();
    }),
  );
}
