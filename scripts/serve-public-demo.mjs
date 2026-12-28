#!/usr/bin/env node
/**
 * Runs the public demo's production build from the files the build packed (`output: "standalone"`
 * in next.config.ts), as its tests do:
 *
 *   PUBLIC_DEMO=1 npm run build
 *   node scripts/serve-public-demo.mjs 3200     then open http://localhost:3200
 *
 * With --prepare it only adds the static files, which on Vercel are served by the CDN. The
 * server's log goes to .next/public-demo-<port>.log as well as to the screen.
 */
import { spawn } from "node:child_process";
import { cpSync, createWriteStream, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const standalone = path.join(root, ".next/standalone");
const [argument = "3200"] = process.argv.slice(2);

if (!existsSync(path.join(standalone, ".public-demo/shop.tar.gz"))) {
  console.error("There is no build of the public demo here. Make it first: PUBLIC_DEMO=1 npm run build");
  process.exit(1);
}
if (!existsSync(path.join(standalone, ".next/static"))) {
  cpSync(path.join(root, ".next/static"), path.join(standalone, ".next/static"), { recursive: true });
  cpSync(path.join(root, "public"), path.join(standalone, "public"), { recursive: true });
}
if (argument !== "--prepare") {
  const log = createWriteStream(path.join(root, `.next/public-demo-${Number(argument)}.log`));
  const server = spawn(process.execPath, [path.join(standalone, "server.js")], {
    env: { ...process.env, PORT: String(Number(argument)), HOSTNAME: "localhost" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr]) {
    stream.pipe(log, { end: false });
    stream.pipe(process.stdout, { end: false });
  }
  server.on("exit", (code) => process.exit(code ?? 1));
  for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM"])) process.on(signal, () => server.kill());
}
