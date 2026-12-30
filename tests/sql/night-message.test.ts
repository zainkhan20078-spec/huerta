import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { OwnerMessage } from "@/lib/bot";
import { FEATURES } from "@/lib/features/registry";
import { nightStore } from "@/lib/reports/night-cron";
import { loadNight, loadRuns, nightMessageTime } from "@/lib/reports/night-data";
import { morningLines } from "@/lib/reports/night-format";
import { nightSend, type NightDeps } from "@/lib/reports/night-send";
import { composeNight } from "@/lib/reports/nightly-job";
import { daysToTell } from "@/lib/reports/told";
import { addDays } from "@/lib/time";
import { supabaseOver } from "../support/pglite-supabase";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, recordSale, setNow, setOpeningDays, setTills, submitEntry } from "./helpers";

/** One night on the real tables and claims: Tiendas 1 and 2 sell on the tablet, Tienda 3 on its scale. No channel: what would go out is kept. */

const DAY = "2026-12-28";
const TOMORROW = addDays(DAY, 1);
let db: PGlite;
let fruit: string;
let sent: string[];
let now: Date;
const clock = async (time: string, day = DAY) => {
  const at = await madridInstant(db, day, time);
  now = new Date(at);
  await setNow(db, at);
};
const switches = [{ key: "scale_sales", shop_id: null, enabled: true }];

const deps = (): NightDeps => {
  const client = supabaseOver(db);
  return {
    now: () => now,
    store: nightStore(client),
    night: (date) => loadNight(client, date, switches),
    compose: (night) => composeNight(client, night, switches),
    send: async (message: OwnerMessage) => (sent.push((typeof message.text === "string" ? message.text : message.text("plain", "es")).replace(/\u00a0/g, " ")), { delivered: true, channel: "telegram", messageRef: "test:1" }),
    allowed: async () => true,
  };
};
const close = async (shop: number, time: string) => {
  await clock(time);
  await submitEntry(db, "day_finish", shop, DAY, {});
  return nightSend(DAY, shop, deps());
};
const total = (printed_total: number, more: object = {}) => submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, scales: [{ scale_no: 1, printed_total, was_reset: true }], ...more });

beforeAll(async () => {
  sent = [];
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await clock("08:00", addDays(DAY, -20));
  await setTills(db, [1, 2]);
  for (const shop of [1, 2, 3]) await setOpeningDays(db, shop, EVERY_DAY, addDays(DAY, -60));
  fruit = await createProduct(db, { name: "Naranja", crateWeightGrams: 15_000 });
  await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) select s, $1, 90000, 'unloading', gen_random_uuid() from generate_series(1, 3) s", [fruit]);
});
afterAll(() => db.close());

it("waits for the last shop until 22:30, names the one that is missing, tells its closing once, and adds the correction at 04:30", async () => {
  await clock("18:00");
  await recordSale(db, { shopId: 1, items: [{ product_id: fruit, grams_sold: 10_000, price_per_kg: 2 }] });
  await recordSale(db, { shopId: 2, items: [{ product_id: fruit, grams_sold: 5_000, price_per_kg: 2 }] });
  expect(await close(1, "21:04")).toEqual({ sent: false, skipped: "OUTSIDE_WINDOW" });
  await clock("21:30");
  expect(await nightSend(DAY, "clock", deps())).toEqual({ sent: false, skipped: "WAITING" });
  expect(await close(2, "21:41")).toEqual({ sent: false, skipped: "WAITING" });
  await clock("22:30");
  expect(await nightSend(DAY, "clock", deps())).toMatchObject({ sent: true });
  expect(sent).toHaveLength(1);
  const [message] = sent;
  expect(message.split("\n\n").slice(0, 2)).toEqual(["Cierre 28/12/2026", "Tienda 1     20,00 €\nTienda 2     10,00 €\nTienda 3         s/d  sin cerrar\nTotal 1 y 2  30,00 €"]);
  // A step is named once it is built.
  expect(message.includes("Falta en Tienda 3: el total de la balanza.")).toBe(!(FEATURES.scale_sales as { pending?: true }).pending);
  // Decision 74: Tienda 3, whose sales by product nobody wrote down, is in no product block; and no zero of it anywhere.
  expect(message).toMatch(/Naranja\nShop 1 .*10,000 kg +20,00 €\nShop 2 .*\nTotal Shop 1 y Shop 2/);
  expect(message).not.toMatch(/\nShop 3 +s\/d/);
  expect(message).toContain("Shop 3\nVentas  s/d\nSin datos de ventas por producto.");
  // (The zeros left are Tiendas 1 and 2's margin: their fruit has no cost here.)
  expect(message.split("\n").filter((l) => /(Shop|Tienda) 3/.test(l) && /(^|\s)0,00/.test(l))).toEqual([]);

  await clock("22:40");
  await total(592.4);
  expect(await close(3, "22:41")).toEqual({ sent: false, skipped: "ALREADY_RAN" });
  await nightSend(DAY, 3, deps());
  await clock("22:50");
  await nightSend(DAY, "clock", deps());
  expect(sent.slice(1)).toEqual(["Tienda 3 ha cerrado a las 22:41.\nVentas 592,40 €."]);
  const client = supabaseOver(db);
  expect(await nightMessageTime(client, DAY)).toBe("22:30");

  // 04:30: nothing new. Then the owner puts the total right.
  const morning = async () => {
    const days = await Promise.all(daysToTell(await loadRuns(client, TOMORROW), TOMORROW).map(async ({ day, told }) => ({ told, night: await loadNight(client, day, switches) })));
    return morningLines(days, DAY, "es").lines.map((l) => l.replace(/\u00a0/g, " "));
  };
  await clock("04:30", TOMORROW);
  expect(await morning()).toEqual([]);
  const booking = (await db.query<{ id: string }>("select id from public.scale_bookings where shop_id = 3 and replaced_at is null")).rows[0].id;
  await submitEntry(db, "scale_sales", 3, DAY, { day_from: DAY, replaces: booking, scales: [{ scale_no: 1, printed_total: 595.6, was_reset: true }] }, { actor: "owner" });
  expect(await morning()).toEqual(["Tienda 3, ahora: 595,60 €."]);
});
