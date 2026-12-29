import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mergedDay } from "@/lib/closing/merge";
import { eveningOf } from "@/lib/closing/status";
import { CLOSING_STEPS, ClosingInfoSchema, type ClosingDay } from "@/lib/closing/types";
import type { Entry } from "@/lib/offline/outbox";
import { addDays } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, madridInstant, setNow, setOpeningDays, setTills, submitEntry, value } from "../sql/helpers";
import { uuid } from "../support/till-world";
import { DAY, entry } from "./world";

/** The tablet's day before anything is sent, and the database's once it all has arrived: the same evening. */

let db: PGlite;
let fruit: string[];
beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await setNow(db, await madridInstant(db, addDays(DAY, -20), "08:00"));
  await setTills(db, [1, 2]);
  await setOpeningDays(db, 3, EVERY_DAY, addDays(DAY, -60));
  fruit = [];
  for (const name of ["Plátano", "Kiwi", "Lechuga"]) fruit.push(await createProduct(db, { name, crateWeightGrams: 18_000 }));
  await db.query("insert into public.inventory_ledger (shop_id, product_id, grams_delta, movement_type, reference_id) select 3, p, 90000, 'unloading', gen_random_uuid() from unnest($1::uuid[]) p", [fruit]);
});
afterAll(() => db.close());

const read = async (shop = 3) => ClosingInfoSchema.parse((await value<{ closing: unknown }>(db, "public.till_snapshot($1::smallint)", [shop])).closing);

it("money moved on a day off is in the next float, on a tablet without a network since Saturday too", async () => {
  const [SATURDAY, SUNDAY] = [addDays(DAY, -2), addDays(DAY, -1)];
  await setOpeningDays(db, 2, [1, 2, 3, 4, 5, 6], addDays(DAY, -60));
  await setNow(db, await madridInstant(db, SATURDAY, "20:40"));
  const saturday = await read(2);
  const on = async (n: number, day: string, t: string, kind: "cash_count" | "cash_movement", payload: object) => {
    const at = new Date(await madridInstant(db, day, t)).toISOString();
    return entry(n, kind, (kind === "cash_count" ? { ...payload, counted_at: at } : payload) as never, { at, day });
  };
  const own = [
    await on(901, SATURDAY, "21:05", "cash_count", { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted: 300 }),
    await on(902, SUNDAY, "11:00", "cash_movement", { direction: "out", reason: "withdrawal", amount: 30.1 }),
    await on(903, SUNDAY, "11:05", "cash_movement", { direction: "in", reason: "change_added", amount: 10 }),
    await on(904, SUNDAY, "11:06", "cash_movement", { direction: "out", reason: "expense", amount: 5 }),
    await on(905, SUNDAY, "11:07", "cash_movement", { cancels: uuid(904) }),
  ];
  const float = (i: typeof saturday, entries: readonly Entry[]) => {
    const { amount, day, moved, counted_before } = mergedDay(i, DAY, entries).float;
    return { amount, day, moved, counted_before };
  };
  const offline = float(saturday, own);
  expect(offline).toEqual({ amount: 79.9, day: SATURDAY, moved: -20.1, counted_before: true });
  // Whatever part of it has arrived, seen on Monday or in Saturday's and Sunday's old data.
  for (const [i, { event }] of own.entries()) {
    await setNow(db, new Date(Date.parse(event.occurred_at) + 1000).toISOString());
    const dayOf = { cash_count: SATURDAY, cash_movement: SUNDAY }[event.kind as "cash_count" | "cash_movement"];
    // On Sunday the last days are Saturday and Sunday.
    expect(float(await read(2), own.slice(i)), `before ${event.event_id}`).toEqual(offline);
    await submitEntry(db, event.kind, 2, dayOf, event.payload, { id: event.event_id, at: event.occurred_at });
    expect(float(await read(2), own.slice(i + 1)), `after ${event.event_id}`).toEqual(offline);
  }
  await setNow(db, await madridInstant(db, DAY, "08:00"));
  expect(float(await read(2), [])).toEqual(offline);
});

it("says of an evening typed without a network what the server says when it has come", async () => {
  await setNow(db, await madridInstant(db, DAY, "20:40"));
  const empty = await read();
  const time = async (t: string) => new Date(await madridInstant(db, DAY, t)).toISOString();
  const count = (n: number, product_id: string, grams: number, quarters: number, at: string) => entry(n, "counts", { context: "closing", list: fruit, items: [{ id: uuid(700 + n), product_id, counted_at: at, grams, quarters }] }, { at });
  const total = (n: number, printed_total: number, at: string, more: object = {}) => entry(n, "scale_sales", { day_from: DAY, scales: [{ scale_no: 1, printed_total, was_reset: true }], ...more }, { at });
  const own: Entry[] = [
    entry(801, "waste", { product_id: fruit[0], grams: 3000, entry: "typed" }, { at: await time("20:45") }),
    count(802, fruit[0], 9000, 2, await time("20:47")),
    count(803, fruit[1], 0, 0, await time("20:48")),
    count(804, fruit[0], 13_500, 3, await time("20:50")),
    entry(805, "cash_movement", { direction: "out", reason: "supplier", amount: 60 }, { at: await time("20:52") }),
    entry(806, "cash_movement", { direction: "out", reason: "expense", amount: 4.5 }, { at: await time("20:53") }),
    entry(807, "cash_movement", { cancels: uuid(806) }, { at: await time("20:54") }),
    count(808, fruit[2], 4500, 1, await time("20:58")),
    total(809, 592.4, await time("21:03")),
    total(810, 595.6, await time("21:06"), { replaces: uuid(809) }),
    entry(811, "cash_count", { opening_float: 100, card_total: 310.15, bizum_total: 24, float_left: 100, counted: 290.85, counted_at: await time("21:10") }, { at: await time("21:12") }),
    entry(812, "day_finish", {}, { at: await time("21:12") }),
    entry(813, "day_finish", {}, { at: await time("21:20") }),
  ];
  const tablet = mergedDay(empty, DAY, own);

  await setNow(db, await madridInstant(db, DAY, "22:15"));
  for (const { event } of own) await submitEntry(db, event.kind, 3, DAY, event.payload, { id: event.event_id, at: event.occurred_at });
  const polled = await read();
  const server = polled.days[1];

  const ms = (t: string | null) => t && Date.parse(t);
  const told = (d: ClosingDay) => ({
    finished: ms(d.finished_at),
    waste: d.waste.map((w) => [w.event_id, w.grams, ms(w.at), w.entry, w.voided_at]),
    list: [d.count_list, d.to_count],
    counted: d.counted.map((c) => [c.product_id, c.grams, c.quarters, ms(c.counted_at)]),
    booking: d.booking && { ...d.booking, made_at: ms(d.booking.made_at), earlier: d.booking.earlier.map((e) => [e.takings, ms(e.made_at)]) },
    movements: d.movements.map((m) => [m.id, m.direction, m.amount, m.cancels]),
    // The sum itself is the server's until G works it out here too.
    cash: d.cash.status === "none" ? null : [d.cash.count_id, d.cash.counted, d.cash.cash_in, d.cash.cash_out, d.cash.float_left, d.cash.card_total, ms(d.cash.counted_at), d.cash.versions],
  });
  expect(told(tablet)).toEqual(told(server));

  // Delivered, and still remembered by the tablet: nothing doubles, and the server's own words stay.
  expect(mergedDay(polled, DAY, own.map((e) => ({ ...e, state: "delivered" as const })))).toEqual(server);
  const evening = (d: ClosingDay) => eveningOf(d, { steps: CLOSING_STEPS, actor: "staff", current: true, tillOn: false });
  expect(evening(server)).toMatchObject({ missing: [], steps: [{ figure: "3 de 3" }, { status: "done" }, { status: "done" }] });
  expect(evening(tablet).missing).toEqual([]);
});
