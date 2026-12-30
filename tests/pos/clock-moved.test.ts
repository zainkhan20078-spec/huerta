import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { correctedTime } from "@/lib/closing/clock";
import type { RecordSaleRequest } from "@/lib/contracts";
import { ChargedLog } from "@/lib/offline/charged";
import { CLOCK_MOVED_KEY, noteClockMoved, type ClockChange } from "@/lib/offline/clock-moved";
import { EntryOutbox } from "@/lib/offline/outbox";
import { MemoryOutboxStore } from "@/lib/offline/outbox-store";
import { SaleQueue } from "@/lib/offline/sale-queue";
import { MemorySaleStore } from "@/lib/offline/sale-store";
import { TillClock } from "@/lib/offline/till-clock";
import { madridToday } from "@/lib/time";
import { fakeBrowser } from "../offline-pages/browser";

/** A tablet without a network whose clock is put right while things wait on it: each has to reach the server with its own time. */

const HOUR = 3_600_000;
const START = Date.parse("2026-12-28T17:00:00Z");
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let real: number;
/** How far the tablet's clock is ahead (positive) or behind. */
let wrong: number;
let network: boolean;
let arrived: { id: string; at: string; day?: string }[];
const device = () => real + wrong;

const fetchImpl = async (_url: string, init: RequestInit) => {
  if (!network) throw new TypeError("Failed to fetch");
  const body = JSON.parse(String(init.body)) as { sale_id?: string; event_id?: string; sold_at?: string; occurred_at?: string; sent_at: string; day?: string };
  arrived.push({ id: (body.sale_id ?? body.event_id)!, at: correctedTime((body.sold_at ?? body.occurred_at)!, body.sent_at, new Date(real)), day: body.day });
  return new Response(JSON.stringify(body.sale_id ? { sale_id: body.sale_id, total_amount: 1, duplicate: false } : { event_id: body.event_id, duplicate: false, result: null }), { status: 200 });
};

const stores = { sales: new MemorySaleStore(), entries: new MemoryOutboxStore() };
/** The page as it opens: `behindBy` is what it knows of the clock, `changed` what the worker says of a change before. */
function open(behindBy: number, changed: ClockChange | null = null) {
  const clock = new TillClock(device, () => real);
  clock.observe(new Date(device() + behindBy).toISOString());
  const sales = new SaleQueue({ store: stores.sales, now: device, fetchImpl, clock: { look: () => clock.look(), changed: () => changed } });
  const outbox = new EntryOutbox({ store: stores.entries, sales, now: device, fetchImpl, clock, clockChanged: changed, locks: null, channel: null });
  const sell = (n: number) => sales.enqueue({ sale_id: ID(n), shop_id: 1, payment_method: "cash", items: [{ product_id: ID(99), grams_sold: 1000, price_per_kg: 1 }], sold_at: new Date(device()).toISOString() } as RecordSaleRequest);
  const pay = (n: number) => outbox.forShop(1).submit({ id: ID(n), kind: "cash_movement", payload: { direction: "out", reason: "supplier", amount: 60 }, label: { title: "Dinero", detail: "" } } as never);
  const close = () => {
    outbox.dispose();
    sales.dispose();
  };
  return { clock, sales, outbox, sell, pay, close };
}

beforeEach(() => {
  const browser = fakeBrowser(() => new Response());
  vi.stubGlobal("window", browser.window);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  stores.sales = new MemorySaleStore();
  stores.entries = new MemoryOutboxStore();
  [real, wrong, network, arrived] = [START, 0, false, []];
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const WRONG = [-80, -5, 5, 80] as const;

describe.each(WRONG)("a clock %d hours wrong, put right without a network", (hours) => {
  /** Sold and noted an hour after START with the wrong clock, two hours after with the right one, sent after three. */
  const check = () => {
    for (const [n, after] of [[1, 1], [2, 1], [3, 2], [4, 2]] as const) {
      const mine = arrived.filter((a) => a.id === ID(n));
      expect(mine.length, `item ${n}`).toBeGreaterThan(0);
      for (const { at, day } of mine) {
        expect(Math.abs(Date.parse(at) - (START + after * HOUR)), `item ${n}`).toBeLessThan(60_000);
        if (day) expect(day).toBe(madridToday(new Date(START + after * HOUR)));
      }
    }
  };

  it.each(["while the till is open", "and the till restarted", "and restarted twice", "with a second tab that notices later"])("%s", async (how) => {
    wrong = hours * HOUR;
    let till = open(-wrong);
    real += HOUR;
    await till.sell(1);
    await till.pay(2);
    real += HOUR;
    wrong = 0;
    if (how !== "while the till is open") {
      const changed = { by: -hours * HOUR, from: START + hours * HOUR };
      const other = till;
      if (how !== "with a second tab that notices later") till.close();
      till = open(0, changed);
      await till.sell(3);
      await till.pay(4);
      other.clock.look();
      if (how === "and restarted twice") {
        till.close();
        till = open(0, changed);
      }
    } else {
      await till.sell(3);
      await till.pay(4);
      expect(till.clock.wrongBy()).toBe(0);
    }
    real += HOUR;
    network = true;
    await till.sales.flush({ force: true });
    await till.outbox.resume();
    await vi.waitFor(() => expect(new Set(arrived.map((a) => a.id)).size).toBe(4));
    check();
    till.close();
  });

  it("not put right: as before", async () => {
    wrong = hours * HOUR;
    const till = open(-wrong);
    real += HOUR;
    await till.sell(1);
    await till.pay(2);
    real += HOUR;
    await till.sell(3);
    await till.pay(4);
    network = true;
    await till.sales.flush({ force: true });
    await till.outbox.resume();
    await vi.waitFor(() => expect(new Set(arrived.map((a) => a.id)).size).toBe(4));
    check();
    expect(window.localStorage.getItem(CLOCK_MOVED_KEY)).toBeNull();
  });
});

describe("the open till notices", () => {
  const clockOf = (behindBy: number) => {
    let steady = 0;
    const clock = new TillClock(device, () => steady);
    const told: number[] = [];
    clock.onMoved = ({ by }) => told.push(by);
    clock.observe(new Date(device() + behindBy).toISOString());
    return { clock, told, pass: (ms: number, asleep = false) => ((real += ms), (steady += asleep ? 0 : ms)) };
  };

  it("nothing after a night's sleep, in which the browser's own clock stands still", () => {
    wrong = 5 * HOUR;
    const { clock, told, pass } = clockOf(-wrong);
    pass(9 * HOUR, true);
    expect([clock.wrongBy(), told]).toEqual([-5 * HOUR, []]);
  });

  it("a right clock set back by mistake: nothing goes to the wrong day", () => {
    const { clock, told, pass } = clockOf(0);
    pass(HOUR);
    wrong = -24 * HOUR;
    expect(clock.day()).toBe("2026-12-28");
    expect([clock.wrongBy(), told]).toEqual([24 * HOUR, [-24 * HOUR]]);
  });
});

it("what the tablet has charged is put on the clock of now too: the drawer counts it once", () => {
  const log = new ChargedLog(() => window.localStorage, () => START);
  const sale = { sale_id: ID(1), shop_id: 1, payment_method: "cash", items: [{ product_id: ID(99), grams_sold: 1000, price_per_kg: 1 }], sold_at: new Date(START + 5 * HOUR).toISOString() } as RecordSaleRequest;
  log.add(sale); // an hour before the copy was made, by a clock five hours ahead
  noteClockMoved("sales", { by: -5 * HOUR, from: START + 6 * HOUR }, [ID(1)]);
  expect(log.since(1, new Date(START + HOUR), []).count).toBe(0);
  expect(log.since(1, new Date(START - HOUR), []).count).toBe(1);
});
