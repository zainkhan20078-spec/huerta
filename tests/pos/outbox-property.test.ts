import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Entry } from "@/lib/offline/outbox";
import { FakeServer, paidOut, refusal, saleOf, scaleTotal, Tablet, takeBack, uuid, waste, type Fate, type Tab } from "../support/till-world";

/**
 * B.md section 6, test 27. Seeded histories of one tablet: entries of every sort, sales, lost, late and broken
 * answers, refusals, questions, entries that always fail, an expired PIN, a full disk, a clock that is changed,
 * "Deshacer", pages killed at any point and opened again, one to three tabs, polls that overlap deliveries.
 *
 * At every moment: whatever a person has saved is on the screen, from the queue or from the poll.
 * At the end, once the network is back: every entry is on the server exactly once, or is here as a question,
 * a refusal or waiting (only what always fails, and what refers to it). Nothing undone or taken away was ever
 * stored there, nothing the form kept was, and every sale has arrived once or is one the server always fails on.
 *
 * To run one history again: HISTORY=123 npx vitest run tests/pos/outbox-property.test.ts
 */

const HISTORIES = 500;
const STEPS = 45;
const ONLY = process.env.HISTORY;
const seeds = ONLY ? [Number(ONLY)] : Array.from({ length: HISTORIES }, (_, i) => i + 1);

function random(seed: number): () => number {
  let a = seed * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Made {
  id: string;
  tab: Tab;
  /** saved: submit() resolved. form: it rejected. open: the page died before it did. */
  outcome: "open" | "saved" | "form";
  gone: "undone" | "removed" | null;
  /** Somebody asked for that, and the page died before it could answer: it may be gone or not. */
  asked: "undone" | "removed" | null;
  sort: "waste" | "money" | "cancel" | "total";
  target?: string;
}

const seen = { sent: 0, applied: 0, undone: 0, removed: 0, revised: 0, retried: 0, kills: 0, form: 0, sales: 0, left: 0, lostAnswers: 0, salesStuck: 0 };

class History {
  readonly server = new FakeServer();
  readonly tablet = new Tablet(this.server);
  readonly made = new Map<string, Made>();
  readonly polls = new WeakMap<Tab, Set<string>>();
  sold = 0;
  /** "Cobrar" has said that they are stored. */
  readonly sales: string[] = [];
  /** Refused for good until it is corrected. */
  readonly refused = new Set<string>();
  featureOff = false;
  calm = false;
  next = 1;

  constructor(readonly rnd: () => number) {
    const { server, tablet } = this;
    const share = { ok: 0.55, lost: 0.12, "answer-lost": 0.12, late: 0.07, fault: 0.09, nonsense: 0.05 } satisfies Record<Fate, number>;
    server.fate = () => {
      if (this.calm) return "ok";
      let at = this.rnd();
      for (const [fate, part] of Object.entries(share) as [Fate, number][]) {
        at -= part;
        if (at < 0) {
          if (fate === "answer-lost" || fate === "late") seen.lostAnswers += 1;
          return fate;
        }
      }
      return "ok";
    };
    server.latency = () => Math.floor(this.rnd() ** 3 * 4_000);
    server.judge = (event) => {
      if (event.kind === "scale_sales" && event.payload.replaces === undefined) return refusal(409, "ANSWER_NEEDED", { question: "replace", data: {} });
      if (event.kind === "waste" && this.featureOff) return refusal(403, "FEATURE_OFF");
      if (this.refused.has(event.event_id) && !(event.kind === "waste" && event.payload.grams === 777)) return refusal(422, "ENTRY_DAY_NOT_ALLOWED");
      return null;
    };
    tablet.storageFails = () => !this.calm && this.rnd() < 0.03;
    tablet.storageDelay = () => Math.floor(this.rnd() * 25);
  }

  chance(p: number): boolean {
    return this.rnd() < p;
  }
  pick<T>(list: readonly T[]): T | undefined {
    return list[Math.floor(this.rnd() * list.length)];
  }

  open(): void {
    const tab = this.tablet.open();
    this.polls.set(tab, new Set(this.server.events.keys())); // the page comes with the day as the server has it
    void tab.queue.resume();
    void tab.core.resume();
  }

  poll(tab: Tab): void {
    const started = tab.core.pollStarted();
    setTimeout(() => {
      const day = new Set(this.server.events.keys());
      setTimeout(() => {
        if (tab.dead || !this.server.session || !this.server.online) return;
        this.polls.set(tab, day);
        tab.core.pollArrived(started, true);
      }, this.rnd() * 1_500);
    }, this.rnd() * 1_500);
  }

  submit(tab: Tab, sort: Made["sort"]): void {
    const id = uuid(this.next++);
    const target = sort === "cancel" ? this.pick([...this.made.values()].filter((m) => m.sort === "money" && m.outcome === "saved" && m.gone === null && m.asked === null))?.id : undefined;
    if (sort === "cancel" && target === undefined) return;
    const made: Made = { id, tab, outcome: "open", gone: null, asked: null, sort, target };
    this.made.set(id, made);
    if (this.chance(0.06)) this.server.broken.add(id);
    else if (this.chance(0.1)) this.refused.add(id);
    const hold = sort === "waste" && this.chance(0.6) ? { hold: true as const } : {};
    const entry = sort === "waste" ? waste(1 + Math.floor(this.rnd() * 500), { id, ...hold }) : sort === "money" ? paidOut(5, id) : sort === "total" ? scaleTotal(600, id) : takeBack(target ?? "", id);
    // Two taps on the same key: saved if either was.
    let taps = this.chance(0.15) ? 2 : 1;
    const settle = (saved: boolean) => {
      taps -= 1;
      if (saved) made.outcome = "saved";
      else if (taps === 0 && made.outcome === "open") made.outcome = "form";
    };
    for (let tap = taps; tap > 0; tap--) tab.outbox.submit(entry).then(() => settle(true), () => settle(false));
  }

  /** What a person does about what is shown as a question or refused. */
  attend(tab: Tab, entry: Entry): void {
    const made = this.made.get(entry.id);
    if (made === undefined) return;
    const label = { title: "x", detail: "y" };
    if (entry.state === "refused" && entry.refusal?.status === 403) {
      tab.outbox.retry(entry.id).then(() => (seen.retried += 1), () => undefined);
    } else if (this.chance(0.5) && entry.event.kind === "scale_sales") {
      tab.outbox.revise(entry.id, { ...entry.event.payload, replaces: uuid(900_000) }, label).then(() => (seen.revised += 1), () => undefined);
    } else if (this.chance(0.5) && entry.event.kind === "waste") {
      tab.outbox.revise(entry.id, { ...entry.event.payload, grams: 777 }, label).then(() => (seen.revised += 1), () => undefined);
    } else if (this.chance(0.5)) {
      // With it go the ones that cancel it.
      const both = [made, ...[...this.made.values()].filter((m) => m.target === made.id)];
      const mark = (as: Partial<Made>) => both.forEach((m) => Object.assign(m, as));
      mark({ asked: "removed" });
      tab.outbox.remove(made.id).then(
        () => {
          mark({ gone: "removed" });
          seen.removed += 1;
        },
        () => mark({ asked: null }),
      );
    }
  }

  step(): void {
    const { tablet, server } = this;
    const tab = this.pick(tablet.tabs);
    if (tab === undefined) return this.open();
    const dice = this.rnd();
    if (dice < 0.3) this.submit(tab, this.pick(["waste", "waste", "money", "cancel", "total"] as const) ?? "waste");
    else if (dice < 0.42) {
      const sale = saleOf(500_000 + this.sold++, new Date(tablet.now()).toISOString());
      if (this.chance(0.12)) this.server.broken.add(sale.sale_id);
      void tab.queue.enqueue(sale).then(() => {
        this.sales.push(sale.sale_id);
        return tab.queue.flush();
      });
    } else if (dice < 0.52) {
      // A key tapped too late finds it already waiting.
      const held = this.pick(tab.outbox.entries().filter((e) => e.state === "held" || (e.state === "pending" && this.chance(0.3))));
      const made = held && this.made.get(held.id);
      if (made) {
        made.asked = "undone";
        void tab.outbox.undo(made.id).then((undone) => {
          made.asked = null;
          // Tapped in two tabs at once, the later one hears that it was too late.
          if (undone) [made.gone, seen.undone] = ["undone", seen.undone + 1];
        });
      }
    } else if (dice < 0.64) {
      const asks = this.pick(tab.outbox.entries().filter((e) => e.state === "question" || e.state === "refused"));
      if (asks) this.attend(tab, asks);
    } else if (dice < 0.7) {
      tab.kill();
      seen.kills += 1;
      if (tablet.tabs.length === 0) this.open();
    } else if (dice < 0.74 && tablet.tabs.length < 3) this.open();
    else if (dice < 0.79) server.online = !server.online;
    else if (dice < 0.82) server.session = !server.session;
    else if (dice < 0.85) this.featureOff = !this.featureOff;
    else if (dice < 0.88) tablet.skew = (this.rnd() - 0.5) * 7_200_000;
    else if (dice < 0.91) void tab.core.releaseHeld();
    else if (dice < 0.96) this.poll(tab);
    else if (server.online) this.comeBack();
    if (this.chance(0.5)) for (const t of tablet.tabs) this.tick(t);
    if (this.chance(0.1) && server.session) for (const t of tablet.tabs) void t.core.resume();
  }

  tick(tab: Tab): void {
    void tab.queue.flush();
    tab.core.tick();
  }
  comeBack(): void {
    for (const t of this.tablet.tabs) {
      void t.queue.flush({ force: true });
      void t.core.run("force");
    }
  }

  /** Nothing a person has saved is ever missing from the screen of the tab it was saved in. */
  lookAtTheScreen(when: string): void {
    for (const made of this.made.values()) {
      if (made.outcome !== "saved" || made.gone !== null || made.tab.dead) continue;
      const shown = made.tab.outbox.entries().filter((e) => e.id === made.id);
      expect(shown.length, `${when}: ${made.sort} ${made.id} twice`).toBeLessThanOrEqual(1);
      // Removed or undone in this instant: the storage knows before the person is told.
      const settled = this.tablet.entries.rows.has(made.id) || this.server.events.has(made.id);
      if (settled) expect(shown.length === 1 || this.polls.get(made.tab)?.has(made.id), `${when}: ${made.sort} ${made.id} is on no screen`).toBe(true);
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-28T12:00:00.000Z"), toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function live(seed: number): Promise<void> {
  const rnd = random(seed);
  const history = new History(rnd);
  const { server, tablet, made } = history;
  history.open();
  for (let step = 0; step < STEPS; step++) {
    history.step();
    await vi.advanceTimersByTimeAsync(Math.floor(rnd() ** 2 * 9_000));
    history.lookAtTheScreen(`history ${seed}, step ${step}`);
  }

  // Everything is well again, except the entries that always fail.
  history.calm = true;
  history.featureOff = false;
  [server.online, server.session] = [true, true];
  if (tablet.tabs.length === 0) history.open();
  for (let round = 0; round < 40; round++) {
    for (const tab of tablet.tabs) {
      history.tick(tab);
      history.poll(tab);
      for (const e of tab.outbox.entries()) if (e.refusal?.status === 403) void tab.outbox.retry(e.id).catch(() => undefined);
    }
    if (round === 0) history.comeBack();
    await vi.advanceTimersByTimeAsync(15_000);
    history.lookAtTheScreen(`history ${seed}, quiet round ${round}`);
  }

  const name = `history ${seed}`;
  expect(new Set(server.applied).size, `${name}: something was stored twice`).toBe(server.applied.length);
  const stay = new Set((await tablet.sales.list()).map((s) => s.sale_id));
  const shown = new Set(tablet.tabs[0]?.queue.unsentSales().map((s) => s.sale_id));
  for (const id of history.sales) {
    expect(server.sales.has(id), `${name}: sale ${id} is on both sides or on neither`).toBe(!stay.has(id));
    if (stay.has(id)) expect(server.broken.has(id) && shown.has(id), `${name}: sale ${id} waits for nothing, or is not shown`).toBe(true);
  }
  seen.salesStuck += [...stay].filter((id) => server.broken.has(id)).length;

  const screen = new Map((tablet.tabs.at(0)?.outbox.entries() ?? []).map((e) => [e.id, e]));
  for (const { id, outcome, gone, asked, sort, target } of made.values()) {
    const there = server.events.has(id);
    const here = tablet.entries.rows.has(id);
    const what = `${name}: ${sort} ${id} (${outcome}, ${gone ?? "kept"})`;
    expect(there && here, `${what} is on both sides`).toBe(false);
    if (gone === "undone") expect(server.sent.includes(id), `${what} was sent`).toBe(false);
    if (gone !== null || outcome === "form") {
      expect(there || here, `${what} is still somewhere`).toBe(false);
      continue;
    }
    if (here) {
      seen.left += 1;
      const entry = screen.get(id);
      expect(entry, `${what} is here and on no screen`).toBeDefined();
      // Only what always fails may still wait, and what refers to something that is still here.
      const refersToIt = target !== undefined && tablet.entries.rows.has(target);
      if (entry?.state === "pending") expect(server.broken.has(id) || refersToIt, `${what} waits for nothing`).toBe(true);
      else expect(entry?.state, what).toMatch(/^(question|refused)$/);
      if (entry?.refusal) expect(["ENTRY_DAY_NOT_ALLOWED"], what).toContain(entry.refusal.code);
    } else if (outcome === "saved" && !there) {
      // On neither side: only a person can have done that, on a page that died before it could say so.
      expect(asked, `${what} is lost`).not.toBeNull();
      if (asked === "undone") expect(server.sent.includes(id), `${what} was sent`).toBe(false);
    }
  }
  seen.sent += server.sent.length;
  seen.applied += server.applied.length;
  seen.sales += server.sales.size;
  seen.form += [...made.values()].filter((m) => m.outcome === "form").length;
  for (const tab of [...tablet.tabs]) tab.kill();
}

it(`${seeds.length} histories: every entry arrives once, or is on the screen`, async () => {
  for (const seed of seeds) await live(seed);
  if (process.env.HISTORY_COUNTS) process.stdout.write(`${JSON.stringify(seen)}\n`);
  if (seeds.length > 1) for (const [what, times] of Object.entries(seen)) expect(times, `no history has any: ${what}`).toBeGreaterThan(50);
}, 180_000);
