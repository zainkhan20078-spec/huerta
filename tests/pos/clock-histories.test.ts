import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { correctedTime } from "@/lib/closing/clock";
import type { TillEventRequest } from "@/lib/closing/events";
import type { RecordSaleRequest } from "@/lib/contracts";
import { EntryOutbox } from "@/lib/offline/outbox";
import { MemoryOutboxStore } from "@/lib/offline/outbox-store";
import { SaleQueue } from "@/lib/offline/sale-queue";
import { MemorySaleStore } from "@/lib/offline/sale-store";
import { TillClock } from "@/lib/offline/till-clock";
import { madridToday } from "@/lib/time";
import { fakeBrowser } from "../offline-pages/browser";
import { paidOut, saleOf, uuid } from "../support/till-world";

/**
 * Days of a tablet, at random, against the true time: its clock is set right and wrong, it sleeps, it restarts from its
 * stored page, has two tabs, gets right and wrong answers to "¿Qué hora es?". Each history is lived twice: with the till as
 * it is, and as release 5 was. Nothing may arrive with a worse time than it did there.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const NEAR = 5 * MIN;

type Step =
  | { do: "sell" | "pay" | "offline" | "second tab" | "poll late" }
  /** The network is back: a poll and the queues, in either order. */
  | { do: "online"; first: "poll" | "send" }
  /** `sleep`: the browser's steady clock stands still. */
  | { do: "pass" | "sleep"; ms: number }
  /** Somebody sets the clock to so far from the right time. */
  | { do: "set"; wrong: number }
  | { do: "restart"; answer: "right" | "wrong" };

interface Item {
  at: number;
  day?: string;
  /** Release 5 would not have opened its till: there is nothing to compare with. */
  shut: boolean;
  misled: boolean;
  arrived?: number;
  body?: string;
}

/** The worker's decision (worker.ts), which its own tests hold to this. */
function openFrom(copy: { at: number; skew: number }, device: number, wrong: number, answer: "right" | "wrong", now: boolean): { skew: number | null; misled: boolean } {
  const at = (time: number) => (time < copy.at - 10 * MIN ? "clock" : time >= copy.at + 72 * HOUR ? "old" : "open");
  const [stored, asRead] = [at(device + copy.skew), at(device)];
  const shut = { skew: null, misled: false };
  if (!now || Math.abs(copy.skew) <= NEAR) return stored === "open" ? { skew: copy.skew, misled: false } : shut;
  if (stored === "clock") return asRead === "open" ? { skew: 0, misled: false } : shut;
  if (asRead !== "open") return stored === "open" ? { skew: copy.skew, misled: false } : shut;
  const truth = Math.abs(wrong) <= NEAR ? "bien" : Math.abs(wrong + copy.skew) <= NEAR ? "mal" : null;
  if (truth === null && answer === "right") return shut;
  const said = answer === "right" ? truth : truth === "bien" ? "mal" : "bien";
  if (said === "mal") return stored === "open" ? { skew: copy.skew, misled: answer === "wrong" } : shut;
  return { skew: 0, misled: answer === "wrong" };
}

async function live(steps: readonly Step[], start: number, wrong0: number, now: boolean): Promise<Map<string, Item>> {
  let [real, wrong, steady, online, n] = [start, wrong0, 0, true, 0];
  const device = () => real + wrong;
  const items = new Map<string, Item>();
  const stores = { sales: new MemorySaleStore(), entries: new MemoryOutboxStore() };
  let copy = { at: real, skew: -wrong };
  let open = true;
  let shutBefore = false;
  let misled = false;

  const fetchImpl = async (_url: string, init: RequestInit) => {
    if (!online) throw new TypeError("Failed to fetch");
    const body = JSON.parse(String(init.body)) as RecordSaleRequest & TillEventRequest;
    const id = body.sale_id ?? body.event_id;
    const item = items.get(id)!;
    item.arrived ??= Math.min(Date.parse(correctedTime(body.sold_at ?? body.occurred_at, body.sent_at, new Date(real))), real);
    item.day ??= body.day;
    item.body ??= String(init.body);
    return new Response(JSON.stringify(body.sale_id ? { sale_id: id, total_amount: 1, duplicate: false } : { event_id: id, duplicate: false, result: null }), { status: 200 });
  };
  const page = (skew: number) => {
    const born = steady;
    const clock = new TillClock(device, now ? () => steady - born : undefined);
    clock.assume(new Date(device() + skew).toISOString());
    const sales = new SaleQueue({ store: stores.sales, now: device, fetchImpl, clock: now ? clock : undefined });
    return { clock, sales, outbox: new EntryOutbox({ store: stores.entries, sales, now: device, fetchImpl, clock, locks: null, channel: null }) };
  };
  let tabs = [page(-wrong)];
  const poll = () => {
    for (const { clock } of tabs) clock.observe(new Date(real).toISOString(), clock.mark());
    copy = { at: real, skew: -wrong };
    misled = false;
  };
  const send = async () => {
    for (const { sales, outbox } of tabs) {
      await sales.flush({ force: true });
      await outbox.resume();
    }
  };
  poll();
  for (const step of steps) {
    // As every fifteen seconds.
    for (const { clock } of tabs) clock.look();
    if (step.do === "sell" || step.do === "pay") {
      if (!open) continue;
      const id = uuid(++n);
      items.set(id, { at: real, shut: shutBefore, misled });
      const { sales, outbox } = tabs[n % tabs.length];
      if (step.do === "sell") await sales.enqueue(saleOf(n, new Date(device()).toISOString()));
      else await outbox.forShop(1).submit(paidOut(60, id));
      if (online) await send();
    } else if (step.do === "pass" || step.do === "sleep") {
      real += step.ms;
      if (step.do === "pass") steady += step.ms;
      if (online && open) poll();
    } else if (step.do === "set") wrong = step.wrong;
    else if (step.do === "offline") online = false;
    else if (step.do === "second tab" && open) tabs = [...tabs, page(online ? -wrong : copy.skew)].slice(-2);
    else if (step.do === "poll late" && online) {
      // Answered, and read only after the tablet has slept.
      const [marks, said] = [tabs.map((t) => t.clock.mark()), new Date(real).toISOString()];
      real += 3 * HOUR;
      tabs.forEach((t, i) => t.clock.observe(said, marks[i]));
    } else if (step.do === "online") {
      online = true;
      if (!open) tabs = [page(-wrong)];
      [open, shutBefore] = [true, false];
      if (step.first === "poll") poll();
      await send();
      poll();
      await send();
    } else if (step.do === "restart") {
      for (const { sales, outbox } of tabs) {
        outbox.dispose();
        sales.dispose();
      }
      if (online) {
        tabs = [page(-wrong)];
        continue;
      }
      // Both lives note the same things: release 5 as well where its till would have been shut, but that is not compared.
      const [ours, before] = [openFrom(copy, device(), wrong, step.answer, true), openFrom(copy, device(), wrong, step.answer, false)];
      open = ours.skew !== null;
      shutBefore = before.skew === null;
      misled = ours.misled;
      tabs = [page((now ? ours.skew : before.skew) ?? copy.skew)];
    }
  }
  online = true;
  if (!open) tabs = [page(-wrong)];
  poll();
  await send();
  await vi.waitFor(() => expect([...items.values()].every((i) => i.arrived !== undefined)).toBe(true));
  for (const { sales, outbox } of tabs) {
    outbox.dispose();
    sales.dispose();
  }
  return items;
}

beforeEach(() => {
  vi.stubGlobal("window", fakeBrowser(() => new Response()).window);
  for (const level of ["warn", "info"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const off = (item: Item) => Math.abs(item.arrived! - item.at);
const rightDay = (item: Item) => item.day === undefined || item.day === madridToday(new Date(item.at));

function dice(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
/** New Year, both nights of the summer time, the end of a shop's evening at 06:00, an ordinary afternoon. */
const STARTS = ["2026-12-31T22:30:00Z", "2027-03-27T23:30:00Z", "2027-03-28T00:30:00Z", "2026-10-24T23:30:00Z", "2026-12-28T04:30:00Z", "2026-12-28T17:00:00Z"].map((t) => Date.parse(t));
const WRONG = [-80, -24, -8, -5, -1, 1, 5, 8, 24, 80].map((h) => h * HOUR);

function history(roll: () => number, clocks: readonly number[]): { steps: Step[]; start: number; wrong: number } {
  const one = <T>(of: readonly T[]): T => of[Math.floor(roll() * of.length)];
  const steps = Array.from({ length: 16 }, (): Step => {
    const k = roll();
    if (k < 0.22) return { do: "sell" };
    if (k < 0.36) return { do: "pay" };
    if (k < 0.5) return { do: "pass", ms: one([1, 20, 60, 300, 720]) * MIN };
    if (k < 0.58) return { do: "sleep", ms: one([1, 5, 8, 24]) * HOUR };
    if (k < 0.7) return { do: "set", wrong: roll() < 0.6 ? 0 : one(clocks) };
    if (k < 0.8) return { do: "restart", answer: roll() < 0.7 ? "right" : "wrong" };
    if (k < 0.83) return { do: "second tab" };
    if (k < 0.85) return { do: "poll late" };
    if (k < 0.94) return { do: "offline" };
    return { do: "online", first: one(["poll", "send"]) };
  });
  return { steps, start: one(STARTS), wrong: roll() < 0.4 ? 0 : one(clocks) };
}

const RUNS = Number(process.env.CLOCK_HISTORIES ?? 400);

describe("random histories", () => {
  it("with a right clock not a letter of what is sent differs from release 5", async () => {
    let items = 0;
    for (let seed = 1; seed <= RUNS; seed++) {
      const drawn = history(dice(seed), [0]);
      // An answer read hours late made release 5 take a right clock for a wrong one.
      const [steps, start] = [drawn.steps.filter((s) => s.do !== "poll late"), drawn.start];
      const [ours, before] = [await live(steps, start, 0, true), await live(steps, start, 0, false)];
      for (const [id, item] of ours) {
        items++;
        // Where the clock is not certain when it is sent, only sent_at is missing: the server then takes the time as it is.
        const { sent_at, ...sent } = JSON.parse(item.body!) as { sent_at?: string };
        const { sent_at: sentBefore, ...sentThen } = JSON.parse(before.get(id)!.body!) as { sent_at?: string };
        expect(sent).toEqual(sentThen);
        if (sent_at !== undefined) expect(sent_at).toBe(sentBefore);
        expect([off(item) < NEAR, rightDay(item)], `seed ${seed}, ${id}`).toEqual([true, true]);
      }
    }
    expect(items).toBeGreaterThan(RUNS);
  });

  it("with clocks set wrong and right nothing arrives with a worse time than in release 5, and more are right", async () => {
    const tally = { items: 0, wrongBefore: 0, wrongNow: 0, dayBefore: 0, dayNow: 0, dayWorse: 0, dayWorseMisled: 0, notOpenBefore: 0, notOpenBeforeWrong: 0 };
    for (let seed = 1; seed <= RUNS; seed++) {
      const { steps, start, wrong } = history(dice(seed + 100_000), WRONG);
      const [ours, before] = [await live(steps, start, wrong, true), await live(steps, start, wrong, false)];
      for (const [id, item] of ours) {
        if (item.shut) {
          tally.notOpenBefore++;
          if (off(item) >= NEAR) tally.notOpenBeforeWrong++;
          continue;
        }
        const then = before.get(id)!;
        const where = `seed ${seed}, ${id}: ${JSON.stringify({ start: new Date(start), wrong: wrong / HOUR, steps })}`;
        expect(off(item), where).toBeLessThan(Math.max(NEAR, off(then) + NEAR));
        tally.items++;
        tally.wrongBefore += Number(off(then) >= NEAR);
        tally.wrongNow += Number(off(item) >= NEAR);
        tally.dayBefore += Number(!rightDay(then));
        tally.dayNow += Number(!rightDay(item));
        // The day an entry is put on is what the till takes for today.
        const worse = rightDay(then) && !rightDay(item);
        tally.dayWorse += Number(worse && !item.misled);
        tally.dayWorseMisled += Number(worse && item.misled);
        if (process.env.CLOCK_HISTORIES && worse && !item.misled) process.stdout.write(`day worse, ${where}\n`);
      }
    }
    if (process.env.CLOCK_HISTORIES) process.stdout.write(`${JSON.stringify(tally)}\n`);
    expect(tally.wrongNow).toBeLessThan(tally.wrongBefore * 0.8);
    // Not never: after three or four settings of the clock without a network either guess may be the lucky one.
    expect(tally.dayNow).toBeLessThan(tally.dayBefore * 0.8);
    expect(tally.dayWorse).toBeLessThanOrEqual(Math.ceil(tally.items / 5_000));
  });
});

describe("what was found wrong before", () => {
  const T = STARTS[5];
  const at = async (steps: Step[], wrong: number, now = true) => [...(await live(steps, T, wrong * HOUR, now)).values()].map((i) => Math.round((i.arrived! - i.at) / HOUR));
  const [sell, pay, offline] = [{ do: "sell" }, { do: "pay" }, { do: "offline" }] as const;
  const online = { do: "online", first: "send" } as const;
  const pass = (h: number): Step => ({ do: "pass", ms: h * HOUR });
  const sleep = (h: number): Step => ({ do: "sleep", ms: h * HOUR });
  const set = (h: number): Step => ({ do: "set", wrong: h * HOUR });

  it("a wrong answer moves nothing that waits, nor what is noted after it", async () => {
    expect(await at([offline, pass(6), sell, pay, pass(1), { do: "restart", answer: "wrong" }, sell, pay, online], 5)).toEqual([0, 0, 0, 0]);
  });

  it("eight hours of sleep are no correction of a clock eight hours behind", async () => {
    expect(await at([offline, sell, pass(1), sell, sleep(8), sell, pay, online], -8)).toEqual([0, 0, 0, 0]);
  });

  it("put right once and twice, by the same step too: each sale keeps its time, before and after", async () => {
    expect(await at([offline, sell, pay, pass(1), set(0), online, offline, sell, pass(1), sell, online], 5)).toEqual([0, 0, 0, 0]);
    expect(await at([{ do: "set", wrong: 2 * HOUR }, online, offline, sell, pass(1), set(1), online, offline, sell, pass(1), set(0), online], 2)).toEqual([0, 0]);
    expect(await at([offline, sell, pass(1), set(0), pass(1), online], 5, false)).toEqual([2]); // release 5: five hours later, but no later than when it arrived
  });

  it("what remains: after a sleep or a restart without a network the time is only as good as the clock when it is sent", async () => {
    expect(await at([offline, sleep(8), sell, pass(1), set(0), online], 5)).toEqual([1]);
    expect(await at([offline, sleep(8), sell, pass(1), set(0), online], 5, false)).toEqual([1]);
  });
});
