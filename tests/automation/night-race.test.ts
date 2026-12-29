import { expect, it } from "vitest";
import { nightSend } from "@/lib/reports/night-send";
import { at, DAY } from "../closing/world";
import { night, NightWorld } from "./support/night";

/**
 * The clock at 22:30 and shops that close in that second, in every order their steps can take: each closing is told
 * exactly once, in the message or by the short one. Every wait for the database or the channel is a place where
 * the others may go on.
 */

type Step = () => void;

/** Runs `work` once for every order of its steps; `choose` says which of the waiting ones goes next. */
async function everyOrder(work: (gate: (who: string) => Promise<void>) => Promise<unknown>[], check: (order: string) => void, limit = 60_000): Promise<number> {
  const todo: number[][] = [[]];
  let runs = 0;
  while (todo.length > 0) {
    if (++runs > limit) throw new Error("too many orders");
    const path = todo.pop() as number[];
    const waiting: { who: string; go: Step }[] = [];
    const order: string[] = [];
    let running = 0;
    const gate = (who: string) => new Promise<void>((go) => waiting.push({ who, go }));
    const all = work(gate).map((p) => ((running += 1), p.finally(() => (running -= 1))));
    for (let depth = 0; ; depth++) {
      // Everybody goes on until they wait at a gate.
      for (let i = 0; i < 12; i++) await Promise.resolve();
      if (waiting.length === 0) {
        if (running === 0) break;
        continue;
      }
      waiting.sort((a, b) => a.who.localeCompare(b.who));
      const pick = path[depth] ?? 0;
      if (path[depth] === undefined) for (let other = 1; other < waiting.length; other++) todo.push([...path.slice(0, depth), ...Array<number>(depth - Math.min(depth, path.length)).fill(0), other]);
      const [next] = waiting.splice(pick, 1);
      order.push(next.who);
      next.go();
    }
    await Promise.all(all);
    check(order.join(" "));
  }
  return runs;
}

/** Shops 1 and 2 closed long ago. Shop 3's closing is there from the moment its transaction commits. */
function world(gate: (who: string) => Promise<void>) {
  let committed = false;
  const w = new NightWorld(() => night(committed ? { 3: { closedAt: at("22:30") } } : { 3: { closedAt: null } }));
  w.time = at("22:30");
  const as = (who: string) => {
    const { deps } = w;
    const at = <A extends unknown[], T>(f: (...args: A) => Promise<T>) => async (...args: A): Promise<T> => {
      await gate(who);
      return f(...args);
    };
    return { ...deps, night: at(deps.night), send: at(deps.send), store: { tryStart: at(deps.store.tryStart), finish: at(deps.store.finish), read: at(deps.store.read) } };
  };
  const closing = async (who: string) => {
    await gate(who); // the transaction has begun, and waits for a lock
    committed = true;
    await nightSend(DAY, 3, as(who));
  };
  return { w, clock: (who: string) => nightSend(DAY, "clock", as(who)), closing };
}

const tellings = (sent: readonly string[]) => sent.filter((text) => text.includes("Tienda 3 ha cerrado") || /^night ..3/.test(text)).length;

it("the clock and one closing: told once in every order", async () => {
  let current: ReturnType<typeof world>;
  const seen = new Set<string>();
  const runs = await everyOrder(
    (gate) => ((current = world(gate)), [current.clock("clock"), current.closing("shop")]),
    (order) => {
      expect([current.w.sent.filter((t) => t.startsWith("night")).length, tellings(current.w.sent)], order).toEqual([1, 1]);
      seen.add(current.w.sent.join(" + "));
    },
  );
  expect(runs).toBeGreaterThan(100);
  // Both ways do happen.
  expect([...seen].sort()).toEqual(["night 12- + Tienda 3 ha cerrado a las 22:30.", "night 123"]);
});

it("a closing the tablet delivers twice at once, beside the clock: still once", async () => {
  // Three callers have too many orders for all of them: a large, repeatable part.
  let seed = 5;
  const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  for (let run = 0; run < 3_000; run++) {
    const waiting: { who: string; go: Step }[] = [];
    const order: string[] = [];
    const current = world((who) => new Promise<void>((go) => waiting.push({ who, go })));
    let running = 3;
    const all = [current.clock("clock"), current.closing("a"), current.closing("b")].map((p) => p.finally(() => (running -= 1)));
    while (running > 0) {
      for (let i = 0; i < 12; i++) await Promise.resolve();
      if (waiting.length === 0) continue;
      const [one] = waiting.splice(Math.floor(next() * waiting.length), 1);
      order.push(one.who);
      one.go();
    }
    await Promise.all(all);
    expect([current.w.sent.filter((t) => t.startsWith("night")).length, tellings(current.w.sent)], order.join(" ")).toEqual([1, 1]);
  }
});

it("the short message fails: the next delivery of the same closing sends it", async () => {
  const { w, closing } = world(async () => undefined);
  await nightSend(DAY, "clock", w.deps);
  w.fails = 1;
  await closing("shop");
  expect(tellings(w.sent)).toBe(0);
  await closing("again");
  await closing("and again");
  expect(tellings(w.sent)).toBe(1);
});
