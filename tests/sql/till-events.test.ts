import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { QuestionSchema, TillEventAnswerSchema } from "@/lib/closing/events";
import { addDays, madridToday, weekdayOf } from "@/lib/time";
import { createProduct, createTestDb, EVERY_DAY, expectRpcError, madridInstant, one, recordSale, setOpeningDays, value } from "./helpers";

/**
 * submit_till_event (migration 20261229000500): the one door for what a tablet queues. What each
 * kind does is tested with its kind; this uses one that only writes down what it was given.
 */

let db: PGlite;
const today = madridToday();
const day = (n: number) => addDays(today, n);

beforeAll(async () => {
  db = await createTestDb();
  await db.exec(`
    create function private.apply_ping(p_event public.till_events) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
    begin
      if p_event.payload ->> 'doubt' = 'yes' and p_event.payload #>> '{answers,sure}' is distinct from 'yes' then
        perform private.ask('over_stock', jsonb_build_object('product_name', 'Tomate'));
      end if;
      return jsonb_build_object('n', p_event.payload -> 'n', 'at', p_event.occurred_at, 'unsent', p_event.unsent_sales);
    end; $$;`);
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec("delete from public.till_events; delete from public.calendar_events; update public.shops set closed_weekdays = null, closed_weekdays_since = null");
});

const body = (o: object = {}) => ({ event_id: randomUUID(), kind: "ping", shop_id: 3, day: today, occurred_at: new Date().toISOString(), actor: "staff", payload: { n: 1 }, ...o });
const submit = async (event: object) => TillEventAnswerSchema.parse(await value(db, "public.submit_till_event($1::jsonb)", [JSON.stringify(event)]));
const stored = () => value<number>(db, "(select count(*)::int from public.till_events)");

describe("a retry", () => {
  it("gets the first answer again, also with another sent_at or number of unsent sales", async () => {
    const event = body({ sent_at: new Date().toISOString(), unsent_sales: 0 });
    const first = await submit(event);
    expect(first).toMatchObject({ duplicate: false, result: { n: 1 } });
    expect(await submit({ ...event, sent_at: new Date(Date.now() + 5000).toISOString(), unsent_sales: 2 })).toEqual({ ...first, duplicate: true });
    expect(await stored()).toBe(1);
  });

  it("with the same id and anything else different is a conflict, never a silent second version", async () => {
    const event = body();
    await submit(event);
    for (const other of [{ payload: { n: 2 } }, { shop_id: 2 }, { day: day(-1) }]) await expectRpcError(submit({ ...event, ...other }), "EVENT_ID_CONFLICT");
    expect(await stored()).toBe(1);
  });
});

describe("a question", () => {
  it("writes nothing, says what is asked, and the same entry goes through with the answer", async () => {
    const event = body({ payload: { n: 1, doubt: "yes" } });
    const asked = await expectRpcError(submit(event), "ANSWER_NEEDED");
    expect(QuestionSchema.parse(JSON.parse(asked.detail ?? "null"))).toEqual({ question: "over_stock", data: { product_name: "Tomate" } });
    expect(await stored()).toBe(0);
    expect(await submit({ ...event, payload: { ...event.payload, answers: { sure: "yes" } } })).toMatchObject({ duplicate: false });
  });

  it("an entry this database does not know is told so before anything is written", async () => {
    await expectRpcError(submit(body({ kind: "from_the_future" })), "UNKNOWN_EVENT");
    await expectRpcError(submit(body({ kind: "ping(); drop table x" })), "UNKNOWN_EVENT");
    expect(await stored()).toBe(0);
  });
});

describe("which day, judged by when it was made and never by when it arrives", () => {
  const made = async (n: number, time: string) => ({ occurred_at: await madridInstant(db, day(n), time) });

  it("lets staff write for that day and the opening day before it: a Saturday on Monday, sent on Wednesday, never a Friday", async () => {
    const closedDay = day(-3); // the day between two opening days
    await setOpeningDays(db, 3, EVERY_DAY.filter((w) => w !== weekdayOf(closedDay)), day(-60));
    const monday = await made(-2, "08:00");
    await submit(body({ ...monday, day: day(-2) }));
    await submit(body({ ...monday, day: day(-4) }));
    await expectRpcError(submit(body({ ...monday, day: day(-5) })), "ENTRY_DAY_NOT_ALLOWED");
    await expectRpcError(submit(body({ ...monday, day: day(-1) })), "ENTRY_DAY_NOT_ALLOWED");
  });

  it("without opening days, the day before is the last one with anything recorded, within a week or so", async () => {
    await submit(body({ ...(await made(-6, "21:00")), day: day(-6) }));
    await submit(body({ ...(await made(-2, "08:00")), day: day(-6) }));
    await expectRpcError(submit(body({ ...(await made(-2, "08:00")), day: day(-7) })), "ENTRY_DAY_NOT_ALLOWED");
    // The evening's entry counts for its evening also when it was made after midnight.
    await submit(body({ shop_id: 2, ...(await made(-4, "00:30")), day: day(-5) }));
    await submit(body({ shop_id: 2, ...(await made(-2, "08:00")), day: day(-5) }));
  });

  it("an entry opens no day: not its own, and not a closed one for those that come after it", async () => {
    const monday = await made(-2, "08:00");
    // Nothing was ever recorded here: only the day before.
    await expectRpcError(submit(body({ ...monday, day: day(-6) })), "ENTRY_DAY_NOT_ALLOWED");
    expect(await stored()).toBe(0);
    await submit(body({ ...monday, day: day(-3) }));

    // Closed on that day of the week, on a holiday, and because it "did not open". Before it, an ordinary day.
    const [saturday, sunday] = [day(-4), day(-3)];
    const closed: Record<string, () => Promise<unknown>> = {
      "day off": () => setOpeningDays(db, 3, EVERY_DAY.filter((w) => w !== weekdayOf(sunday)), day(-60)),
      holiday: async () => {
        await setOpeningDays(db, 3, EVERY_DAY, day(-60));
        await db.query("insert into public.calendar_events (event_date, event_name, shops_closed) values ($1, 'Fiesta', true)", [sunday]);
      },
      "did not open": async () => {
        await db.exec("delete from public.calendar_events");
        await db.query("insert into public.shop_closed_days (shop_id, day) values (3, $1)", [sunday]);
      },
    };
    for (const [why, close] of Object.entries(closed)) {
      await close();
      for (const actor of ["staff", "owner"]) {
        await db.exec("delete from public.till_events");
        await submit(body({ ...monday, actor, day: sunday }));
        await submit(body({ ...monday, day: saturday }));
        await expectRpcError(submit(body({ ...monday, day: day(-5) })), "ENTRY_DAY_NOT_ALLOWED");
        expect([why, actor, await stored()]).toEqual([why, actor, 2]);
      }
    }
    // A ticket does: then the shop was open.
    await recordSale(db, { shopId: 3, soldAt: await madridInstant(db, sunday, "11:00"), items: [{ product_id: await createProduct(db, { name: "Manzana" }), grams_sold: 100, price_per_kg: 1 }] });
    await expectRpcError(submit(body({ ...monday, day: saturday })), "ENTRY_DAY_NOT_ALLOWED");
  });

  it("takes an entry up to 30 days on its way, and marks it as late after a week; the owner goes back 30 days", async () => {
    const late = async (n: number) => {
      const event = body({ ...(await made(n, "12:00")), day: day(n) });
      await submit(event);
      return value<boolean>(db, "(select late from public.till_events where event_id = $1)", [event.event_id]);
    };
    expect([await late(-1), await late(-6), await late(-9), await late(-28)]).toEqual([false, false, true, true]);
    await expectRpcError(submit(body({ ...(await made(-32, "12:00")), day: day(-32) })), "ENTRY_TOO_OLD");
    await submit(body({ actor: "owner", day: day(-30) }));
    await expectRpcError(submit(body({ actor: "owner", day: day(-31) })), "ENTRY_DAY_NOT_ALLOWED");
  });
});

describe("the tablet's clock", () => {
  // The day of the oldest entry below: just after midnight that is yesterday.
  const thatDay = madridToday(new Date(Date.now() - 12 * 60_000));
  const minutesAgo = (minutes: number, slow = 0) => new Date(Date.now() - minutes * 60_000 - slow).toISOString();
  const at = async (id: string) => Math.round((Date.now() - Date.parse((await one<{ at: string }>(db, "select to_json(occurred_at) #>> '{}' as at from public.till_events where event_id = $1", [id])).at)) / 60_000);

  it("is put right when it is off by more than 2 minutes, in either direction, and left alone below", async () => {
    for (const [slow, expected] of [[3 * 3_600_000, 10], [-26 * 3_600_000, 10], [60_000, 11]] as const) {
      const event = body({ day: thatDay, occurred_at: minutesAgo(10, slow), sent_at: minutesAgo(0, slow) });
      await submit(event);
      expect(await at(event.event_id), `clock ${slow} ms behind`).toBe(expected);
    }
  });

  it("never dates anything in the future", async () => {
    const event = body({ occurred_at: minutesAgo(-30) });
    await submit(event);
    expect(await at(event.event_id)).toBe(0);
  });
});
