// The public demo's production build, served as hosted (scripts/serve-public-demo.mjs), as our own child process.
// Build it first:  PUBLIC_DEMO=1 npm run build
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

export async function startDemo(port = 3200, extraEnv = {}, nodeArgs = []) {
  const url = `http://localhost:${port}`;
  if (await fetch(url).then(() => true, () => false)) throw new Error(`something already listens on port ${port}`);
  const env = { ...process.env, ...extraEnv, NEXT_TELEMETRY_DISABLED: "1" };
  if (nodeArgs.length) env.NODE_OPTIONS = nodeArgs.join(" ");
  const child = spawn(process.execPath, [path.join(ROOT, "scripts/serve-public-demo.mjs"), String(port)], { cwd: ROOT, env, stdio: "ignore" });
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    // A static file, so that the first page a visitor opens is still the server's first.
    if (await fetch(`${url}/demo/products/naranja.webp`).then((r) => r.ok, () => false)) {
      return {
        url,
        port,
        log: path.join(ROOT, `.next/public-demo-${port}.log`),
        stop: () => spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }),
      };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  throw new Error("the demo server did not start");
}
