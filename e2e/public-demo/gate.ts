import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { shiftClock } from "../support/clock";
import { DEMO_SERVERS } from "./servers";

/**
 * A gate between the browser and the demo's server: it can shut (no network), stop answering (a weak signal) and put a
 * new release in the server's place. Playwright's own setOffline() leaves the address standing; this does not.
 *
 * The new release is the same build with every script under a new name and one key reworded, and with the old names
 * gone, as after a real one.
 */

const PORT = DEMO_SERVERS[0].port + 2;
export const GATE_URL = `http://localhost:${PORT}`;

const CLOCK_MS = Number(process.env.E2E_CLOCK_MS ?? 0);

const OLD = "static/chunks/";
const NEW = "static/chunks-2/";
export const WORDS = { old: "Ajustes de la balanza", new: "Balanza, segunda version" };

/** A tablet's clock that a test sets: `localStorage["test.clock"]` in a page, a message to the worker. */
export function settableClock(): void {
  const Real = Date;
  let off = typeof localStorage === "undefined" ? 0 : Number(localStorage.getItem("test.clock") ?? 0);
  addEventListener("message", (event) => {
    const data = event.data as { testClock?: number } | null;
    if (typeof data?.testClock === "number") off = data.testClock;
  });
  globalThis.Date = new Proxy(Real, {
    construct: (target, args) => (args.length > 0 ? new target(...(args as [number])) : new target(Real.now() + off)),
    get: (target, key) => (key === "now" ? () => Real.now() + off : (Reflect.get(target, key) as unknown)),
  });
}

export class Gate {
  /** The worker's clock can be set (settableClock). */
  clock = false;
  mode: "open" | "shut" | "silent" = "open";
  release: 1 | 2 = 1;
  /** As after going back to a release that knows nothing of copies: no /sw.js, no mark, no header. */
  older = false;
  /** The server behind it. */
  port = Number(process.env.GATE_UPSTREAM ?? DEMO_SERVERS[0].port);
  /** Pages that get no answer though the network is there. */
  block: RegExp | null = null;
  /** "POST /api/pos/sales 200", in order. */
  readonly log: string[] = [];
  private readonly sockets = new Set<Socket>();
  private readonly server = createServer((req, res) => this.pass(req, res));

  async open(): Promise<void> {
    this.server.on("connection", (socket) => {
      if (this.mode === "shut") return socket.destroy();
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => this.server.listen(PORT, resolve));
  }

  async close(): Promise<void> {
    this.set("shut");
    await new Promise((resolve) => this.server.close(resolve));
  }

  set(mode: Gate["mode"]): void {
    this.mode = mode;
    if (mode !== "open") for (const socket of this.sockets) socket.destroy();
  }

  count(line: string): number {
    return this.log.filter((l) => l === line).length;
  }

  private pass(req: IncomingMessage, res: ServerResponse): void {
    const path = req.url ?? "/";
    if (this.mode !== "open") return;
    if (this.block?.test(path)) return void req.socket.destroy();
    if (this.release === 2 && path.includes(OLD)) return void res.writeHead(404).end();
    if (this.older && path === "/sw.js") return void res.writeHead(404).end();
    const upstream = request(
      { host: "localhost", port: this.port, path: path.replace(NEW, OLD), method: req.method, headers: { ...req.headers, "accept-encoding": "identity" } },
      (answer) => {
        this.log.push(`${req.method} ${path.split("?")[0]} ${answer.statusCode}`);
        const headers = { ...answer.headers };
        if (headers.location) headers.location = headers.location.replace(`http://localhost:${this.port}`, GATE_URL);
        if (this.older) {
          delete headers["x-huerta-copies"];
          if (String(headers["content-type"]).includes("html")) {
            const parts: Buffer[] = [];
            answer.on("data", (part: Buffer) => parts.push(part));
            answer.on("end", () => {
              delete headers["content-length"];
              res.writeHead(answer.statusCode ?? 502, headers).end(Buffer.concat(parts).toString("utf8").replaceAll("data-huerta-copy", "data-nothing"));
            });
            return;
          }
        }
        // At night the suite has another time (support/clock.js), the worker too.
        const night = CLOCK_MS === 0 ? "" : `(${shiftClock.toString()})(${CLOCK_MS});`;
        const shift = path === "/sw.js" ? night + (this.clock ? `(${settableClock.toString()})();` : "") : "";
        if (shift !== "") {
          delete headers["content-length"];
          res.writeHead(answer.statusCode ?? 502, headers).write(shift);
          answer.pipe(res);
          return;
        }
        if (this.release === 1 || !/html|javascript|css|x-component/.test(String(headers["content-type"]))) {
          res.writeHead(answer.statusCode ?? 502, headers);
          answer.pipe(res);
          return;
        }
        const parts: Buffer[] = [];
        answer.on("data", (part: Buffer) => parts.push(part));
        answer.on("end", () => {
          delete headers["content-length"];
          delete headers["transfer-encoding"];
          res.writeHead(answer.statusCode ?? 502, headers).end(Buffer.concat(parts).toString("utf8").replaceAll(OLD, NEW).replaceAll(WORDS.old, WORDS.new));
        });
      },
    );
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  }
}
