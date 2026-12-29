import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { QUESTION_WORDS } from "@/lib/closing/question-words";
import { nextStep, type ScaleDraft, type ScaleInfo, type ScaleSales } from "@/lib/closing/scale-sales";
import { ClosingInfoSchema } from "@/lib/closing/types";
import { addDays } from "@/lib/time";
import { SCALE_CASES } from "../../fixtures/question-cases";
import { createTestDb, EVERY_DAY, madridInstant, setNow, setOpeningDays, setTills, submitEntry, value } from "../../sql/helpers";
import { scaleInfo, type Evening } from "../../support/scale-world";

/** The tablet's taps against the database's own rules: the shared cases, then invented evenings (invented money, no scale). */
const DAY = "2026-12-28";
let db: PGlite;

beforeAll(async () => {
  db = await createTestDb({ clock: true });
  await db.exec("delete from public.calendar_events");
  await setNow(db, await madridInstant(db, DAY, "21:30"));
  await setTills(db, [1]);
  await setOpeningDays(db, 3, EVERY_DAY, addDays(DAY, -400));
});
afterAll(() => db.close());

/** Taps until the entry is ready, choosing with `choose` among the keys. */
function finish(draft: ScaleDraft, info: ScaleInfo, day: string, choose: (id: string, labels: string[]) => number) {
  const asked: string[] = [];
  for (let taps = 0; taps < 8; taps += 1) {
    const next = nextStep(draft, info, day);
    if (next.kind === "ready") return { payload: next.payload, takings: next.takings, asked, draft };
    if (next.kind !== "ask") {
      if (next.kind !== "server") throw new Error("back at the form");
      const words = QUESTION_WORDS[next.question.question]!(next.question.data, { kind: "scale_sales", payload: next.payload }, null)!;
      const key = words.answers.find((a) => "payload" in a)!;
      asked.push(`server:${next.question.question}`);
      return { payload: (key as { payload: ScaleSales }).payload, takings: null, asked, draft };
    }
    asked.push(next.ask.id);
    const key = next.ask.keys[choose(next.ask.id, next.ask.keys.map((k) => k.label.replace(/\s/g, " ")))];
    if (key.draft === "form") throw new Error(`${next.ask.id}: «${key.label}» goes back`);
    draft = key.draft;
  }
  throw new Error(`asks for ever: ${asked.join(", ")}`);
}

/** The likeliest honest keys: it is today's, two papers, keep the figure, only today, cleared. */
const honest = (id: string, labels: string[]) =>
  id === "much_higher" || id === "much_lower" ? labels.findIndex((l) => l.startsWith("No, son") || l === "Está bien") : id === "same_paper" || id === "not_reset" || id === "skipped_day" ? 1 : 0;

const info = async () => ClosingInfoSchema.parse((await value<{ closing: unknown }>(db, "public.till_snapshot(3::smallint)")).closing);
const reset = () => db.exec("delete from public.scale_reports; delete from public.scale_bookings; delete from public.till_events");
const send = async (payload: ScaleSales, day = DAY, at?: string) => submitEntry(db, "scale_sales", 3, day, payload, { at, actor: "owner" });

const AS_SERVER: Record<string, string[]> = { repeat: ["repeat"], same_paper: ["repeat"], not_reset: ["not_reset", "includes_previous"] };

it("asks first what the server would ask, in the shared cases, and the database takes every entry", async () => {
  const differs: string[] = [];
  let compared = 0;
  for (const c of SCALE_CASES) {
    await reset();
    for (const before of [...new Set(c.history.map((h) => h.before))].sort((a, b) => b - a)) {
      const scales = c.history.filter((h) => h.before === before).map((h) => (h.total === null ? { scale_no: h.scale, unused: true as const } : { scale_no: h.scale, printed_total: h.total, was_reset: h.reset ?? true }));
      const day = addDays(DAY, -before);
      await send({ day_from: day, scales, answers: { includes_previous: "only_today", skipped_day: "only_today", much_higher: "yes", much_lower: "yes", repeat: "yes_today", scale_missing: "gone" } }, day, await madridInstant(db, day, "21:30"));
    }
    const draft: ScaleDraft = {
      scales: c.scales.map((s) => ({ no: s.scale_no, ...("unused" in s ? { text: "", unused: true } : { text: String(s.printed_total).replace(".", ",") }) })),
      confirmed: true,
      said: {},
    };
    const closing = await info();
    // A scale of last time has a row whether or not the case names it: the tablet cannot send that blank.
    const blank = c.asks === "scale_missing";
    if (blank) draft.scales.push({ no: 2, text: "", gone: true });
    const done = finish(draft, closing, DAY, honest);
    await send(done.payload);
    // Cases that bring their answer, or a total of several days, are about the server alone.
    // And one that already says what to take off: on the tablet that is the answer to a question.
    if (c.answers || c.from || blank || c.scales.some((s) => "deducts" in s)) continue;
    compared += 1;
    const first = done.asked[0] === "cleared" || done.asked[0] === undefined ? null : done.asked[0].replace("server:", "");
    if (!(first === null ? c.asks === null : (AS_SERVER[first] ?? [first]).includes(c.asks ?? ""))) differs.push(`${c.name}: tablet ${first}, server ${c.asks}`);
  }
  expect({ compared, differs }).toEqual({ compared: expect.any(Number), differs: [] });
  console.info(`shared cases: ${SCALE_CASES.length} accepted, ${compared} compared`);
});

/** Deterministic: a failure names its evening. */
let state = 1;
const roll = (n: number) => (state = (state * 48_271) % 2_147_483_647) % n;

interface World {
  history: Evening[];
  /** What each scale's paper still holds, in cents. */
  held: number[];
}

/** One invented evening: true figures, honest answers. Returns what was sold and what got booked. */
function evening(world: World, day: string, scales: number) {
  const sold = Array.from({ length: scales }, () => 20_000 + roll(50_000));
  const paper = sold.map((s, i) => world.held[i] + s);
  const cleared = sold.map(() => roll(14) !== 0);
  return { sold, paper, cleared };
}

function honestly(paper: number[], sold: number[], cleared: boolean[]) {
  const holds = paper.some((p, i) => p !== sold[i]);
  return (id: string, labels: string[]) => {
    if (id === "not_reset") return holds ? 0 : 1;
    if (id === "cleared") return cleared.every(Boolean) ? 0 : 1;
    if (id === "which_not_cleared") return cleared.filter((c) => !c).length === 1 ? cleared.indexOf(false) : labels.length - 1;
    return honest(id, labels);
  };
}

it("2.000 invented evenings: no question is left for the server's rules, and never two about one fact", () => {
  const counts: Record<string, number> = {};
  let wrong = 0;
  let evenings = 0;
  state = 7;
  for (let shop = 0; shop < 100; shop += 1) {
    const scales = 1 + roll(3);
    const world: World = { history: [], held: Array(scales).fill(0) };
    for (let n = 0; n < 20; n += 1, evenings += 1) {
      const day = addDays(DAY, n);
      const { sold, paper, cleared } = evening(world, day, scales);
      const closing = scaleInfo(world.history, { today: day, previous: addDays(day, -1) });
      const draft: ScaleDraft = { scales: paper.map((p, i) => ({ no: i + 1, text: (p / 100).toFixed(2).replace(".", ",") })), confirmed: true, said: {} };
      const done = finish(draft, closing, day, honestly(paper, sold, cleared));
      for (const id of done.asked) counts[id] = (counts[id] ?? 0) + 1;
      // The one rule the tablet does not have itself: under half the lowest day of the month. Its question is shown as it is.
      expect([shop, n, done.asked.filter((a) => a.startsWith("server:") && a !== "server:much_lower")]).toEqual([shop, n, []]);
      expect(done.asked.filter((a) => a === "not_reset" || a === "skipped_day").length).toBeLessThanOrEqual(1);
      const taken = done.payload.scales.map((s, i) => ("printed_total" in s && s.deducts ? Math.round(world.history.at(-1)!.scales[i].total! * 100) : 0));
      if (done.takings !== null && Math.round(done.takings * 100) !== sold.reduce((a, b) => a + b, 0)) wrong += 1;
      world.history.push({ day, scales: done.payload.scales.map((s, i) => ("printed_total" in s ? { no: s.scale_no, total: s.printed_total, takes: taken[i] / 100, reset: s.was_reset } : { no: s.scale_no, total: null })) });
      world.held = paper.map((p, i) => (cleared[i] ? 0 : p));
    }
  }
  console.info(`evenings ${evenings}, money off ${wrong}, asked ${JSON.stringify(counts)}`);
  // With several scales one not cleared can hide under the others: the spec says so (E.md section 8).
  expect(wrong / evenings).toBeLessThan(0.05);
});

it("the database takes what invented evenings send, gaps and two scales included", async () => {
  state = 11;
  for (let shop = 0; shop < 6; shop += 1) {
    await reset();
    const scales = 1 + roll(2);
    const world: World = { history: [], held: Array(scales).fill(0) };
    for (let n = -13; n <= 0; n += 1) {
      const day = addDays(DAY, n);
      const { sold, paper, cleared } = evening(world, day, scales);
      if (n < 0 && roll(8) === 0) {
        world.held = paper.map((p, i) => (cleared[i] ? 0 : p));
        continue; // nobody typed
      }
      await setNow(db, await madridInstant(db, day, "21:30"));
      const closing = await info();
      const draft: ScaleDraft = { scales: paper.map((p, i) => ({ no: i + 1, text: (p / 100).toFixed(2).replace(".", ",") })), confirmed: true, said: {} };
      const done = finish(draft, closing, day, honestly(paper, sold, cleared));
      const answer = await send(done.payload, day);
      if (done.takings !== null) expect([shop, n, (answer.result as { takings: number }).takings]).toEqual([shop, n, done.takings]);
      world.held = paper.map((p, i) => (cleared[i] ? 0 : p));
    }
  }
});
