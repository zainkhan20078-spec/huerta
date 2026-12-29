import type { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, setNow, setOpeningDays, setTills, value } from "../sql/helpers";
import { DrawerWorld, FIRST_DAY, type Fault } from "../support/drawer-world";

/**
 * The drawer as a whole (decisions 69 to 71): random days of one shop with two tablets, see drawer-world.ts. Whatever
 * the order, the app says "Cuadra", the true difference, or that something is missing.
 * DRAWER_HISTORIES=2000 npx vitest run tests/closing/drawer-property.test.ts for more than the usual few.
 */
const HISTORIES = Number(process.env.DRAWER_HISTORIES ?? 12);
const DAYS = 4;

let db: PGlite;
let apple: string;

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await setNow(db, `${addDays(FIRST_DAY, -10)}T08:00:00Z`);
  await setTills(db, [1]);
  for (const shop of [1, 3]) await setOpeningDays(db, shop, EVERY_DAY, addDays(FIRST_DAY, -30));
  apple = await createProduct(db, { name: "Manzana" });
});
afterAll(() => db.close());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** One history, and nothing of it left. `plant`: SQL that brings a fault back. */
async function history(seed: number, fault: Fault | null = null, plant?: string): Promise<DrawerWorld> {
  await db.exec("begin");
  const world = new DrawerWorld(db, apple, seed, seed % 2 === 0, fault);
  try {
    if (plant) await db.exec(plant);
    await world.run(DAYS);
    return world;
  } finally {
    world.close();
    await db.exec("rollback");
  }
}

it(`${HISTORIES} histories: «Cuadra», the true difference, or that something is missing`, { timeout: 3_600_000 }, async () => {
  const said: Record<string, number> = {};
  for (let seed = Number(process.env.DRAWER_SEED ?? 1); seed <= HISTORIES; seed += 1) {
    const world = await history(seed);
    for (const [what, n] of Object.entries(world.said)) said[what] = (said[what] ?? 0) + n;
  }
  if (process.env.DRAWER_HISTORIES) console.log(said);
  // It would be easy never to say anything.
  for (const what of ["server: ok", "server: short", "preview: ok", "preview: short", "tablet: ok", "tablet: short"]) expect(said[what] ?? 0, what).toBeGreaterThan(0);
  // A tablet cut off for days keeps many evenings open; that each has its result in the end is proved by settle().
  expect(2 * (said["server: ok"] + said["server: short"] + (said["server: over"] ?? 0))).toBeGreaterThan(said["server: unknown"]);
});

/** A function of the database with one expression changed. */
async function changed(name: string, from: string | RegExp, to: string): Promise<string> {
  const source = await value<string>(db, "pg_get_functiondef($1::regproc)", [name]);
  const bad = source.replaceAll(from as string, to);
  if (bad === source) throw new Error(`${name} has no ${String(from)}`);
  return `${bad};`;
}
const MIDNIGHT = /private\.start_of_business\(([^()]*)\)/g;
const midnight = "(($1)::timestamp at time zone 'Europe/Madrid')";

const FAULTS: readonly [string, Fault | null, (() => Promise<string>)?][] = [
  ["1. the Bizum of the tickets stored as a number", "bizum as a number"],
  ["2. a payment of an earlier evening booked on today", "payment on today"],
  ["3. the tablet's own sum shown before saving", "the tablet's own sum"],
  ["4. an older count stands though a later one was taken back", null, () => changed("private.apply_cash_count", "k.counted_at >= c.counted_at", "false")],
  ["5. the change of the evening before stored as a number", "opening as a number"],
  ["6. the drawer's day from midnight to midnight", null, async () => (await changed("private.cash_result_of", MIDNIGHT, midnight)) + (await changed("private.opening_float", MIDNIGHT, midnight))],
  ["8. what a tablet still has is not looked at", null, () => changed("private.cash_result_of", "w.day between", "false and w.day between")],
  ["another tablet that says nothing is not looked at", null, () => changed("private.cash_result_of", "v_silent.many > 0", "false")],
  ["81. a silent tablet stands in the way, whatever is answered", null, () => changed("private.tablet_answers", /case when c\.others_used = false .*? then c\.others_at end/g, "null")],
  ["93. the shop's word goes against the owner's", null, () => changed("private.tablet_answers", "coalesce(w.used,", "coalesce(case when greatest(d.used_at, d.answered_at) > w.at then null else w.used end,")],
  ["93. the owner's word holds only for his own count", null, () => changed("private.tablet_answers", "(2, d.owner_used, d.owner_at, true)", "(2, null::boolean, d.owner_at, true)")],
  ["93. the owner's word is kept as the shop's", null, () => changed("private.note_unused_tablets", "set owner_used = c.owner_used, owner_at = c.owner_at", "set answered_at = case when not c.owner_used then c.owner_at end, used_at = case when c.owner_used then c.owner_at else d.used_at end")],
  ["84. a tablet without a network for days is not asked about", null, () => changed("private.unheard_tablets", "c.day - 7", "private.drawer_day_before(c.shop_id, c.day)")],
  ["84. the same tablet is asked about every evening", null, () => changed("private.tablet_answers", "u.answered_at >= u.seen_at", "false")],
  ["82. a shop on its scale counts yesterday at noon", null, () => changed("private.count_in_doubt", "or ((not exists", "or (false and (not exists")],
  ["82. the Bizum added at night waits for a tablet that is off by then", null, () => changed("private.unheard_tablets", "d.seen_at < c.counted_at", "d.seen_at < greatest(c.counted_at, c.card_at, c.bizum_at)")],
  ["98. a verdict is kept only while it stands", null, async () => (await changed("private.verdict_changed", "return p_result ->> 'status' in ('short', 'over')", "return false"))],
  ["98. what a tablet's word changes is noted only when he looks", null, async () => "drop trigger drawer_verdict on public.till_devices;"],
  ["98. what was shown before saving is not kept", null, () => changed("public.note_cash_preview", "in ('short', 'over')", "in ('')")],
  ["a sale between two figures of a count is not looked at", null, () => changed("private.count_in_doubt", "s.created_at > c.counting_from", "false")],
];

/** The first history that meets these is far down: begun there, to save the time. Which word stands when they arrive in another order: tests/sql/cash.test.ts. */
const RARE: ReadonlyMap<string, number> = new Map([["93. the owner's word is kept", 29], ["a sale between", 80]]);
const firstOf = (name: string) => [...RARE].find(([start]) => name.startsWith(start))?.[1] ?? 1;

it.each(FAULTS)("catches %s", { timeout: 600_000 }, async (_name, fault, plant) => {
  const sql = await plant?.();
  let caught: { seed: number; what: string } | null = null;
  for (let seed = firstOf(_name); seed <= 300 && caught === null; seed += 1) {
    await history(seed, fault, sql).catch((err: Error) => {
      if (!err.message.startsWith("Seed ")) throw err;
      caught = { seed, what: err.message.split("\n")[0] };
    });
  }
  if (process.env.DRAWER_HISTORIES) console.log(_name, caught);
  expect(caught).not.toBeNull();
});
