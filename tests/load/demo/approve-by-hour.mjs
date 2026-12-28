// A recruiter's first "Aprobar": can the two waiting requests be approved at any hour of the trading day?
import { tmpdir } from "node:os";
import path from "node:path";
import { serverClock } from "./clock.mjs";
import { ROOT, startDemo } from "./server.mjs";

process.env.LOAD_MANIFEST = path.join(ROOT, ".next/server/server-reference-manifest.json");
const { Client } = await import("../lib.mjs");
const clock = serverClock(tmpdir());
const server = await startDemo(Number(process.env.LOAD_PORT ?? 3200), { LOAD_CLOCK_FILE: clock.file }, clock.preload);
const day = (offset) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date(Date.now() + offset * 86_400_000));
try {
  // Today and the next days, in order (the server only moves forward to a new trading day).
  for (const ahead of (process.env.DAYS ?? "0,1,2,3,5,6,7").split(",").map(Number)) {
    for (const time of ["09:05", "13:58", "20:35"]) {
      await clock.set(`${day(ahead)}T${time}:00+01:00`);
      const c = new Client();
      await c.login("1234", "/admin");
      const view = (await c.request("inventory", "/api/pos/inventory")).json;
      const name = (id) => view.products.find((p) => p.id === id)?.name;
      const results = [];
      for (const t of view.transfers.filter((t) => t.status === "pending")) {
        const has = view.inventory.find((r) => r.shop_id === t.from_shop_id && r.product_id === t.product_id)?.remaining_grams;
        const r = await c.action("approve", "approveTransfer", "/admin", { transfer_id: t.id });
        results.push(`${name(t.product_id)} ${t.grams_amount} g from shop ${t.from_shop_id} (has ${has} g): ${r.ok ? "approved" : r.error.code}`);
      }
      console.log(day(ahead), time, `${results.length} waiting |`, results.join(" | "));
    }
  }
} finally {
  server.stop();
}
