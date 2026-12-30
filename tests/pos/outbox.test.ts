import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_MS, OutboxError } from "@/lib/offline/outbox";
import { readEntries } from "@/lib/offline/outbox-store";
import { FakeServer, paidOut, refusal, saleOf, scaleTotal, Tablet, takeBack, uuid, waste, type Tab } from "../support/till-world";

/** B.md section 6: tests 1, 5, 6 and 13 to 19 of the outbox, with a server and tabs of its own (tests/support/till-world.ts). */

const START = Date.parse("2026-12-28T12:00:00.000Z");
const HOUR = 3_600_000;
const [A, B, C, D] = [1, 2, 3, 4].map(uuid);

let server: FakeServer;
let tablet: Tablet;
let tab: Tab;

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const states = (t: Tab = tab) => Object.fromEntries(t.outbox.entries().map((e) => [e.id, e.state]));
const count = (id: string) => server.sent.filter((s) => s === id).length;

beforeEach(async () => {
  vi.useFakeTimers({ now: START, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  server = new FakeServer();
  tablet = new Tablet(server);
  tab = tablet.open();
  await tab.core.resume();
});
afterEach(() => {
  for (const t of [...tablet.tabs]) t.kill();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("an entry", () => {
  it("is on the tablet when submit() resolves, and on the server once, though two answers are lost", async () => {
    let lost = 2;
    server.fate = () => (lost-- > 0 ? "answer-lost" : "ok");
    const entry = await tab.outbox.submit(waste(350, { id: A }));
    expect(entry).toMatchObject({ id: A, seq: 1, state: "pending", event: { event_id: A, shop_id: 1, day: "2026-12-28", occurred_at: "2026-12-28T12:00:00.000Z", kind: "waste" } });
    expect([...tablet.entries.rows.keys()]).toEqual([A]);
    await pass(8_000);
    expect(server.bodies.map((b) => b.event_id)).toEqual([A, A, A]);
    expect(new Set(server.bodies.map((b) => JSON.stringify([b.payload, b.occurred_at, b.day]))).size).toBe(1);
    expect(server.bodies[2].sent_at).not.toBe(server.bodies[0].sent_at);
    expect(server.applied).toEqual([A]);
    expect(tablet.entries.rows.size).toBe(0);
    expect(tab.outbox.entries()).toMatchObject([{ id: A, state: "delivered", result: { n: 1 } }]);
    expect(tab.outbox.unsent).toBe(0);
  });

  it("is one entry however often the same form is saved", async () => {
    await Promise.all([tab.outbox.submit(waste(350, { id: A })), tab.outbox.submit(waste(350, { id: A }))]);
    await pass(100);
    await tab.outbox.submit(waste(350, { id: A }));
    await pass(100);
    expect(server.applied).toEqual([A]);
    expect(count(A)).toBe(1);
  });

  it("stays in the form when the tablet cannot store it, in the words of the spec, and nothing is sent", async () => {
    tablet.storageFails = () => true;
    const failure = await tab.outbox.submit(waste(350, { id: A })).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(OutboxError);
    expect(failure).toMatchObject({ code: "STORAGE", message: "No se pudo guardar en la tablet. Apúntalo en papel." });
    expect(tab.outbox.status.storageFailed).toBe(true);
    expect([tab.outbox.entries(), tab.outbox.unsent]).toEqual([[], 0]);
    await tab.queue.enqueue(saleOf(50)); // "Cobrar" still works
    await tab.queue.flush();
    tablet.storageFails = () => false;
    await pass(60_000);
    expect(server.sent).toEqual([uuid(50)]);
    await tab.outbox.submit(waste(350, { id: A })); // [Probar otra vez]
    expect(tab.outbox.status.storageFailed).toBe(false);
    await pass(100);
    expect(server.applied).toEqual([uuid(50), A]);
  });

  it("is refused before it is stored when it makes no sense", async () => {
    await expect(tab.outbox.submit(waste(0))).rejects.toMatchObject({ code: "INVALID" });
    expect(tablet.entries.rows.size).toBe(0);
  });

  it("is of the shop's day, also on a tablet three hours ahead", async () => {
    vi.setSystemTime("2026-12-28T21:30:00.000Z");
    tablet.skew = 3 * HOUR;
    tab.clock.observe(new Date().toISOString());
    const { event } = await tab.outbox.submit(waste());
    expect(event).toMatchObject({ day: "2026-12-28", occurred_at: "2026-12-29T00:30:00.000Z" });
    await pass(10);
    expect(server.bodies[0].sent_at?.slice(0, 16)).toBe("2026-12-29T00:30");
  });

  it("the browser has cleared the storage while the page is open: what waits is put back and arrives", async () => {
    server.online = false;
    await tab.outbox.submit(waste(1, { id: A }));
    await tab.outbox.submit(waste(2, { id: B }));
    tablet.entries.wipe();
    await tab.outbox.submit(waste(3, { id: C }));
    await pass(10);
    expect([...tablet.entries.rows.keys()].sort()).toEqual([A, B, C]);
    expect(states()).toEqual({ [A]: "pending", [B]: "pending", [C]: "pending" });
    server.online = true;
    await pass(60_000);
    expect(server.applied).toEqual([A, B, C]);
  });

  it("of another version of the app stays as it is, counts as waiting, and holds up only what refers to it", async () => {
    server.online = false;
    await tab.outbox.submit(paidOut(5, A));
    const raw = tablet.entries.rows.get(A) as { event: { payload: object } };
    tablet.entries.rows.set(A, { ...raw, event: { ...raw.event, payload: { ...raw.event.payload, currency: "EUR" } } });
    tablet.entries.rows.set(D, { id: D, seq: 9, state: "asleep" });
    const before = structuredClone([...tablet.entries.rows.values()]);
    tab.kill();
    server.online = true;
    tab = tablet.open();
    await tab.core.resume();
    expect([tab.outbox.unsent, tab.outbox.status.unreadable]).toEqual([2, 2]);
    await tab.outbox.submit(takeBack(A, B));
    await tab.outbox.submit(waste(1, { id: C }));
    await pass(60_000);
    expect([server.applied, count(B)]).toEqual([[C], 0]);
    expect([tablet.entries.rows.get(A), tablet.entries.rows.get(D)]).toEqual(before);
    expect(readEntries([...tablet.entries.rows.values()]).entries.map((e) => [e.id, e.seq])).toEqual([[B, 10]]);
  });
});

describe("the ten seconds of «Deshacer»", () => {
  it("undone at 5 s: never sent, and nothing left", async () => {
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    expect(states()).toEqual({ [A]: "held" });
    expect(tab.outbox.unsent).toBe(1);
    await pass(5_000);
    expect(await tab.outbox.undo(A)).toBe(true);
    await pass(60_000);
    expect(server.sent).toEqual([]);
    expect(tablet.entries.rows.size).toBe(0);
  });

  it("left alone: sent once, at the end of the ten seconds; then it is too late", async () => {
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    await pass(HOLD_MS - 100);
    expect(server.sent).toEqual([]);
    await pass(200);
    expect(server.sent).toEqual([A]);
    expect(await tab.outbox.undo(A)).toBe(false);
    expect(server.applied).toEqual([A]);
  });

  it("two taps on «Deshacer»: both say that it is undone", async () => {
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    expect(await Promise.all([tab.outbox.undo(A), tab.outbox.undo(A)])).toEqual([true, true]);
    expect(await tab.outbox.undo(A)).toBe(true);
  });

  it("too late is too late, also while the entry still waits for the network", async () => {
    server.online = false;
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    await pass(HOLD_MS + 10);
    expect(await tab.outbox.undo(A)).toBe(false);
    expect(states()).toEqual({ [A]: "pending" });
  });

  it("ends with the next entry, which goes after it", async () => {
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    await tab.outbox.submit({ kind: "day_finish", payload: {}, label: { title: "Cerrar tienda", detail: "" }, id: B });
    await pass(10);
    expect(server.applied).toEqual([A, B]);
  });

  it("ends when the screen goes dark or somebody leaves the till", async () => {
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    await tab.core.releaseHeld();
    await pass(10);
    expect(server.applied).toEqual([A]);
  });

  it.each([["an hour back", -HOUR], ["an hour ahead", HOUR]])("ends in time though the clock is set %s", async (_name, change) => {
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    await pass(3_000);
    tablet.skew = change;
    await pass(HOLD_MS);
    expect(server.applied).toEqual([A]);
  });

  it("the page dies in them: the next one sends it", async () => {
    await tab.outbox.submit(waste(350, { id: A, hold: true }));
    tab.kill();
    tab = tablet.open();
    await tab.core.resume();
    expect(states()).toEqual({ [A]: "held" });
    await pass(HOLD_MS + 10);
    expect(server.applied).toEqual([A]);
  });

  it("undo and the end at the same instant: one wins, and it says which", async () => {
    for (let n = 10; n < 30; n++) {
      await tab.outbox.submit(waste(350, { id: uuid(n), hold: true }));
      await pass(HOLD_MS - 1);
      const undone = tab.outbox.undo(uuid(n));
      if (n % 2) void tab.core.releaseHeld();
      await pass(20);
      expect(server.applied.includes(uuid(n))).toBe(!(await undone));
    }
  });
});

describe("the order", () => {
  it("offline: sale, waste, waste, sale. Online: sale, sale, waste, waste, each once", async () => {
    server.online = false;
    await tab.queue.enqueue(saleOf(50));
    await tab.outbox.submit(waste(1, { id: A }));
    await tab.outbox.submit(waste(2, { id: B }));
    await tab.queue.enqueue(saleOf(51));
    await pass(5_000);
    expect(tab.outbox.unsent).toBe(4);
    expect(server.sent.filter((id) => id === A || id === B)).toEqual([]); // no answer to a sale: no entry is tried
    server.online = true;
    await Promise.all([tab.queue.flush({ force: true }), tab.core.run("force")]);
    expect(server.applied).toEqual([uuid(50), uuid(51), A, B]);
    expect(tab.outbox.unsent).toBe(0);
  });

  it("a sale the server fails on holds no entry up, and is counted on its own day only", async () => {
    server.broken.add(uuid(50));
    await tab.queue.enqueue(saleOf(50));
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(100);
    expect(server.applied).toEqual([A]);
    expect(server.bodies[0].unsent_sales).toBe(1);
    await tab.outbox.submit(waste(1, { id: B, day: "2026-12-27" }));
    await pass(100);
    expect(server.bodies[1]).toMatchObject({ event_id: B, unsent_sales: 0 });
  });

  it("sales never wait for entries: neither for one that gets no answer nor for the outbox's lock", async () => {
    const answer = server.fetch;
    const hanging = vi.fn();
    Object.assign(server, { fetch: (url: string, init: RequestInit) => (url.endsWith("/events") ? (hanging(), new Promise(() => undefined)) : answer(url, init)) });
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(10);
    expect(hanging).toHaveBeenCalledTimes(1);
    await tab.queue.enqueue(saleOf(50));
    void tab.queue.flush();
    await pass(10);
    expect(server.applied).toEqual([uuid(50)]);
  });

  it("entries do not make the sales wait longer for their own next try", async () => {
    server.online = false;
    await tab.queue.enqueue(saleOf(50));
    await tab.queue.flush();
    const due = tab.queue.getSnapshot().nextRetryAt;
    for (let n = 1; n <= 5; n++) await tab.outbox.submit(waste(1, { id: uuid(n) }));
    await pass(100);
    expect(tab.queue.getSnapshot().nextRetryAt).toBe(due);
    expect(server.sent).toEqual([uuid(50)]);
    server.online = true;
    await pass(2_000); // the sale's own timer; the entries follow at once
    expect(server.applied).toEqual([uuid(50), ...[1, 2, 3, 4, 5].map(uuid)]);
  });
});

describe("an entry that cannot go", () => {
  it("always a 500: the others go in the same run, and it is tried again after 2 s, then 4 s", async () => {
    server.broken.add(A);
    await Promise.all([A, B, C].map((id) => tab.outbox.submit(waste(1, { id }))));
    await tab.core.run("new");
    expect(server.sent.slice(0, 3)).toEqual([A, B, C]);
    await pass(1_900);
    expect(count(A)).toBe(1);
    await pass(200);
    expect(count(A)).toBe(2);
    await pass(3_800);
    expect(count(A)).toBe(2);
    await pass(300);
    expect(count(A)).toBe(3);
    expect(states()).toMatchObject({ [A]: "pending", [B]: "delivered", [C]: "delivered" });
  });

  it("two 500 in a row: the run stops; but two that always fail do not starve what is behind them", async () => {
    server.online = false;
    for (const id of [A, B, C, D]) await tab.outbox.submit(waste(1, { id }));
    server.online = true;
    server.sent.length = 0;
    server.broken.add(A).add(B);
    await tab.core.run("force");
    expect(server.sent).toEqual([A, B]);
    await pass(60_000);
    expect(server.applied).toEqual([C, D]);
    expect(states()).toMatchObject({ [A]: "pending", [B]: "pending" });
  });

  it("401: everything stops and stays until the PIN is entered", async () => {
    server.session = false;
    await tab.outbox.submit(waste(1, { id: A }));
    await tab.outbox.submit(waste(1, { id: B }));
    await pass(10 * 60_000);
    expect(server.sent.filter((id) => id === B)).toEqual([]);
    expect(count(A)).toBeLessThanOrEqual(2);
    expect(tab.outbox.status).toMatchObject({ authError: true, nextRetryAt: null });
    expect(states()).toEqual({ [A]: "pending", [B]: "pending" });
    server.session = true;
    await tab.core.resume();
    expect(server.applied).toEqual([A, B]);
    expect(tab.outbox.status.authError).toBe(false);
  });

  it("401 for the sales stops the entries too; a poll that is answered starts them again", async () => {
    server.session = false;
    await tab.queue.enqueue(saleOf(50));
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(100);
    expect(server.sent).toEqual([uuid(50)]);
    server.session = true;
    tab.core.pollArrived(tab.core.pollStarted(), true);
    await pass(100);
    expect(server.applied).toEqual([uuid(50), A]);
  });

  it("a question: it waits for its answer, the ones behind it go, and the answer goes with the same id", async () => {
    server.judge = (e) => (e.kind === "scale_sales" && e.payload.replaces === undefined ? refusal(409, "ANSWER_NEEDED", { question: "replace", data: { booking_id: D, takings: 592.4 } }) : null);
    await tab.outbox.submit(scaleTotal(600, A));
    await tab.outbox.submit(waste(1, { id: B }));
    await pass(100);
    expect(states()).toEqual({ [A]: "question", [B]: "delivered" });
    expect(tab.outbox.entries("scale_sales")[0].question).toEqual({ question: "replace", data: { booking_id: D, takings: 592.4 } });
    await tab.outbox.revise(A, scaleTotal(600, A, { replaces: D }).payload, { title: "Ventas de la balanza", detail: "600,00 €" });
    await pass(100);
    expect(server.events.get(A)?.event.payload).toMatchObject({ replaces: D });
    await expect(tab.outbox.revise(A, scaleTotal(1, A).payload, { title: "", detail: "" })).rejects.toMatchObject({ code: "GONE" });
  });

  it("«El guardado»: the question goes away and nothing is sent", async () => {
    server.judge = () => refusal(409, "ANSWER_NEEDED", { question: "replace", data: {} });
    await tab.outbox.submit(scaleTotal(600, A));
    await pass(100);
    await tab.outbox.remove(A);
    await pass(60_000);
    expect([count(A), tab.outbox.entries(), tab.outbox.unsent]).toEqual([1, [], 0]);
  });

  it("a question this version does not know is shown as a refusal, in the server's words", async () => {
    server.judge = () => refusal(409, "ANSWER_NEEDED", { question: "colour", data: {} });
    await tab.outbox.submit(scaleTotal(600, A));
    await pass(100);
    expect(tab.outbox.entries()).toMatchObject([{ state: "refused", refusal: { status: 409, code: "ANSWER_NEEDED", message: "No: ANSWER_NEEDED" } }]);
  });

  it("an answer that is not from our server (a page of the platform, an older version without this route) refuses nothing", async () => {
    let old = true;
    server.judge = () => (old ? new Response("<h1>404</h1>", { status: 404 }) : null);
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(10_000);
    expect(states()).toEqual({ [A]: "pending" });
    old = false;
    await pass(60_000);
    expect(server.applied).toEqual([A]);
  });

  it("refused: it says why and stays; after a 403 it can go again as it was", async () => {
    let off = true;
    server.judge = () => (off ? refusal(403, "FEATURE_OFF") : null);
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(60_000);
    expect(count(A)).toBe(1);
    expect(tab.outbox.entries()).toMatchObject([{ state: "refused", refusal: { status: 403, code: "FEATURE_OFF", message: "No: FEATURE_OFF" } }]);
    expect(tab.outbox.unsent).toBe(1);
    off = false;
    await tab.outbox.retry(A);
    await pass(100);
    expect(server.applied).toEqual([A]);
  });

  it("an entry that cancels a refused one is never sent, and goes away with it; one that replaces it goes on", async () => {
    server.judge = (e) => (e.event_id === A || e.event_id === C ? refusal(422, "ENTRY_DAY_NOT_ALLOWED") : null);
    await tab.outbox.submit(paidOut(60, A));
    await tab.outbox.submit(takeBack(A, B));
    await tab.outbox.submit(scaleTotal(600, C));
    await tab.outbox.submit(scaleTotal(610, D, { replaces: C }));
    await pass(60_000);
    expect(states()).toEqual({ [A]: "refused", [B]: "pending", [C]: "refused", [D]: "pending" });
    await tab.outbox.remove(A);
    await tab.outbox.remove(C);
    await pass(60_000);
    expect([count(B), server.applied]).toEqual([0, [D]]);
    expect(tablet.entries.rows.size).toBe(0);
  });
});

describe("a delivered entry", () => {
  it("is in entries() until a poll that started after the delivery, and brought the closing, has come", async () => {
    const running = tab.core.pollStarted();
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(100);
    tab.core.pollArrived(running, true);
    expect(states()).toEqual({ [A]: "delivered" });
    const next = tab.core.pollStarted();
    tab.core.pollArrived(next, false);
    expect(states()).toEqual({ [A]: "delivered" });
    tab.core.pollArrived(next, true);
    expect(states()).toEqual({});
  });

  it("is told once, with its result, and a poll is asked for", async () => {
    const [delivered, pollWanted] = [vi.fn(), vi.fn()];
    tab.core.listen({ delivered, pollWanted });
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(100);
    expect(delivered.mock.calls).toMatchObject([[{ id: A, state: "delivered", result: { n: 1 } }]]);
    expect(pollWanted).toHaveBeenCalledTimes(1);
  });

  it("that could not be deleted here is not shown as waiting, and not sent again", async () => {
    server.latency = () => 50;
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(20);
    tablet.storageFails = () => true;
    await pass(100);
    expect([states(), tab.outbox.unsent]).toEqual([{ [A]: "delivered" }, 0]);
    tab.core.pollArrived(tab.core.pollStarted(), true);
    tablet.storageFails = () => false;
    await tab.core.run("force");
    expect([count(A), tablet.entries.rows.size]).toEqual([1, 0]);
  });
});

describe("two tabs", () => {
  it("send each entry once, and both show it from the tap to the poll", async () => {
    const other = tablet.open();
    await other.core.resume();
    server.latency = () => 100;
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(10);
    expect(states(other)).toEqual({ [A]: "pending" });
    void other.core.run("force");
    void tab.core.run("force");
    await pass(1_000);
    expect(count(A)).toBe(1);
    expect([states(tab), states(other)]).toEqual([{ [A]: "delivered" }, { [A]: "delivered" }]);
  });

  it("one is killed while it sends: the other sends it again, and the server has it once", async () => {
    const other = tablet.open();
    await other.core.resume();
    server.latency = () => 100;
    await tab.outbox.submit(waste(1, { id: A }));
    await pass(50);
    void other.core.run("force");
    tab.kill();
    tab = other;
    await pass(1_000);
    expect(count(A)).toBe(2);
    expect(server.applied).toEqual([A]);
    expect(states()).toEqual({ [A]: "delivered" });
  });
});

it("keeps what belongs to another shop, and shows it only in all()", async () => {
  server.online = false;
  await tab.core.forShop(3).submit(waste(1, { id: A }));
  expect(tab.outbox.entries()).toEqual([]);
  expect(tab.outbox.all().map((e) => e.id)).toEqual([A]);
  expect(tab.outbox.unsent).toBe(1);
});

describe("what a count and a poll say of the tablet", () => {
  const counted = (id: string, day = "2026-12-28") => ({ kind: "cash_count", id, day, payload: { opening_float: 100, card_total: 0, bizum_total: 0, float_left: 100, counted: 60, counted_at: `${day}T11:00:00.000Z` }, label: { title: "Contar el dinero", detail: "" } }) as const;

  it("a payment the server always fails on is stepped over, and the count behind it says that something of the day is missing", async () => {
    server.broken.add(A);
    await tab.outbox.submit(paidOut(40, A));
    await pass(10);
    await tab.outbox.submit(counted(B));
    await pass(120_000);
    expect(states()).toEqual({ [A]: "pending", [B]: "delivered" });
    expect(server.bodies.find((b) => b.event_id === B)).toMatchObject({ unsent_sales: 0, waiting: { days: ["2026-12-28"] } });
    // Refused is not sent either.
    server.broken.clear();
    server.judge = () => refusal(422, "ENTRY_DAY_NOT_ALLOWED");
    await pass(120_000);
    expect(states()[A]).toBe("refused");
    expect(tab.core.waiting(1).days).toEqual(["2026-12-28"]);
    expect(tab.core.waiting(3).days).toEqual([]);
    await tab.outbox.remove(A);
    expect(tab.core.waiting(1).days).toEqual([]);
  });

  it("not the count itself nor the one it takes the place of, but yesterday's; and a sale is of the evening until 06:00", async () => {
    server.online = false;
    vi.setSystemTime(Date.parse("2026-12-28T23:10:00.000Z")); // 00:10 in Madrid
    await tab.queue.enqueue(saleOf(50));
    await tab.outbox.submit(counted(A));
    await tab.outbox.submit(counted(B, "2026-12-27"));
    await pass(10);
    server.online = true;
    server.broken.add(uuid(50)).add(A).add(B);
    await tab.outbox.submit(counted(C));
    await pass(300_000);
    expect(server.bodies.filter((b) => b.event_id === C).at(-1)).toMatchObject({ unsent_sales: 1, waiting: { days: ["2026-12-27", "2026-12-28"] } });
    expect(tab.core.waiting(1).as_of < new Date().toISOString()).toBe(true);
  });

  it("a poll names the tablet once its storage has been read", async () => {
    tablet.device = "pos-1";
    const words = new URLSearchParams(tab.core.pollWords(1));
    expect([words.get("device"), words.get("waiting")]).toEqual(["pos-1", ""]);
    const other = tablet.open();
    expect(other.core.pollWords(1)).toBe("");
  });
});
