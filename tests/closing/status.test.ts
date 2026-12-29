import { describe, expect, it } from "vitest";
import { mergedDay } from "@/lib/closing/merge";
import { closesShop, eveningOf, stepWord, wasteWord, type EveningOptions } from "@/lib/closing/status";
import { CLOSING_STEPS, type CashResult, type ClosingDay } from "@/lib/closing/types";
import type { Entry } from "@/lib/offline/outbox";
import { at, counts, DAY, drawer, finish, info, LIST, total, waste, withDay } from "./world";

const SHOP3: EveningOptions = { steps: CLOSING_STEPS, actor: "staff", current: true, tillOn: false };
const evening = (own: readonly Entry[], more: Partial<EveningOptions> = {}, i = info()) => eveningOf(mergedDay(i, DAY, own), { ...SHOP3, entries: own, ...more });
const told = (e: ReturnType<typeof evening>) => e.steps.map((s) => [s.id, stepWord(s), s.figure && s.figure.replace(/\u00a0/g, " ")]);
const all = (day: Partial<ClosingDay>, more: Partial<EveningOptions> = {}) => evening([], more, withDay(day));

const cash = (more: object): CashResult => ({
  status: "ok", missing: [], previous_day: null, opening_float: 100, takings: 592.4, takings_from: "scale", card_total: 310.15, bizum_total: 24, cash_out: 60, cash_in: 0,
  expected: 298.25, counted: 298.25, difference: 0, float_left: 100, after_count: null, without_bizum: null, unsent_sales: 0, counted_at: at("21:08"), count_id: LIST[0], versions: 1, ...more,
}) as CashResult;

describe("what each step says", () => {
  it("nothing yet: three steps are missing", () => {
    const e = evening([]);
    expect(told(e)).toEqual([["counts", "Sin hacer", null], ["scale_sales", "Sin hacer", null], ["cash_count", "Sin hacer", null]]);
    expect([e.missing, e.finishedAt]).toEqual([["counts", "scale_sales", "cash_count"], null]);
  });

  it("the count: 5 of 8 is half done, 8 of 8 is done, nothing to count is done, a past evening nobody counted is not", () => {
    const [half, whole] = [5, 8].map((n) => evening([counts(1, LIST.slice(0, n), { state: "delivered" })]).steps[0]);
    expect([[stepWord(half), half.figure], [stepWord(whole), whole.figure]]).toEqual([["A medias", "5 de 8"], ["Hecho", "8 de 8"]]);
    expect(told(all({ to_count: 0 }))[0]).toEqual(["counts", "Hecho", "nada que contar"]);
    expect(told(all({ to_count: null }))[0]).toEqual(["counts", "Sin hacer", null]);
    // Something counted that is not on the list does not fill it.
    expect(told(all({ to_count: 2, count_list: LIST.slice(0, 2), counted: [{ product_id: LIST[5], grams: 1, units: null, quarters: null, counted_at: at("20:00") }] }))[0]).toEqual(["counts", "Sin hacer", null]);
  });

  it("the drawer is done with whatever result, and says it", () => {
    const said = (more: object) => told(all({ cash: cash(more) }))[2];
    expect(said({ status: "short", difference: -7.4 })).toEqual(["cash_count", "Hecho", "faltan 7,40 €"]);
    expect(said({ status: "over", difference: 2.1 })).toEqual(["cash_count", "Hecho", "sobran 2,10 €"]);
    expect(said({ difference: -0.35 })).toEqual(["cash_count", "Hecho", "cuadra"]);
    expect(said({ status: "unknown", difference: null, missing: ["bizum"] })).toEqual(["cash_count", "Hecho", "falta el Bizum"]);
    expect(said({ status: "unknown", difference: null, missing: ["takings"] })).toEqual(["cash_count", "Hecho", "contado"]);
  });

  it("waste is told and never missing", () => {
    expect([[], [waste(1)], [waste(1), waste(2)]].map((own) => wasteWord(mergedDay(info(), DAY, own)))).toEqual(["nada", "1 apunte", "2 apuntes"]);
    expect(wasteWord({ ...info().days[1], waste: [{ event_id: LIST[0], product_id: LIST[0], grams: 1, units: null, at: at("13:00"), entry: null, voided_at: at("22:10") }] })).toBe("nada");
  });

  it("where the tablet also sold that day the total is the owner's, and nobody waits for it", () => {
    const sold = { tickets: { count: 3, total: 12, bizum: 0 } };
    const e = all(sold);
    expect(told(e)[1]).toEqual(["scale_sales", "Lo apunta el encargado", null]);
    expect(e.missing).toEqual(["counts", "cash_count"]);
    expect(all(sold, { actor: "owner" }).missing).toEqual(["counts", "cash_count"]);
    expect(told(all(sold, { actor: "owner" }))[1]).toEqual(["scale_sales", "", null]);
  });

  it("a shop on the tablet has no total to type, until there is one; an earlier day has no count", () => {
    expect(all({}, { tillOn: true }).steps.map((s) => s.id)).toEqual(["counts", "cash_count"]);
    expect(evening([total(1, 5)], { tillOn: true }).steps.map((s) => s.id)).toEqual(["counts", "scale_sales", "cash_count"]);
    expect(all({}, { current: false }).steps.map((s) => s.id)).toEqual(["scale_sales", "cash_count"]);
    expect(all({}, { steps: ["cash_count"] }).missing).toEqual(["cash_count"]);
  });

  it("asked and refused come first, waiting is said, a draft makes a step half done", () => {
    const e = evening([total(1, 600, { state: "question" }), drawer(2, 290, { state: "refused" }), counts(3, LIST)]);
    expect(told(e)).toEqual([["counts", "Sin enviar", "8 de 8"], ["scale_sales", "Falta una respuesta", null], ["cash_count", "No se pudo guardar", null]]);
    expect(e.missing).toEqual(["scale_sales", "cash_count"]);
    expect(told(evening([counts(3, LIST, { state: "delivered" })]))[0][1]).toBe("Hecho");
    // A saved total and a question about its correction: the saved one stands, the question is told.
    const again = evening([total(1, 592.4, { state: "delivered" }), total(2, 600, { state: "question" })]);
    expect([told(again)[1], again.missing.includes("scale_sales")]).toEqual([["scale_sales", "Falta una respuesta", "592,40 €"], false]);
    const typed = evening([total(1, 592.4)], { drafts: { scale_sales: "falta apuntar el total" } });
    expect([told(typed)[1], typed.missing.includes("scale_sales")]).toEqual([["scale_sales", "A medias", "592,40 €"], true]);
  });
});

describe("when the shop closes by itself", () => {
  const step = (own: readonly Entry[], next: Entry, more: Partial<EveningOptions> = {}, i = info()) => closesShop(evening(own, more, i), evening([...own, next], more, i));

  it("with the last step missing, whichever it is, once there is one after the last sale", () => {
    expect(step([counts(1, LIST), total(2, 592.4)], drawer(3, 290))).toBe(true);
    expect(step([counts(1, LIST), drawer(2, 290)], total(3, 592.4))).toBe(true);
    // Counted last: the money is already counted, so the last sale was before.
    expect(step([total(1, 592.4), drawer(2, 290)], counts(3, LIST))).toBe(true);
    expect(step([counts(1, LIST)], total(2, 592.4))).toBe(false);
    expect(step([total(1, 592.4), drawer(2, 290)], counts(3, LIST.slice(0, 7)))).toBe(false);
  });

  it("not where no step comes after the last sale: only a person knows when that was", () => {
    expect(step([], counts(1, LIST), { steps: ["counts"] })).toBe(false);
    expect(step([], counts(1, LIST), { steps: ["counts", "scale_sales"] }, withDay({ tickets: { count: 1, total: 1, bizum: 0 } }))).toBe(false);
  });

  it("again when «Terminar así» left a gap that is filled later; not for each correction after it", () => {
    const early = [counts(1, LIST), total(2, 592.4), finish(3, at("21:40"))];
    expect(step(early, drawer(4, 290, { at: at("21:55") }))).toBe(true);
    const closed = [counts(1, LIST), total(2, 592.4), drawer(3, 290), finish(4)];
    expect(step(closed, total(5, 595.6, { at: at("21:31") }))).toBe(false);
  });

  it("not while another step is half typed", () => {
    expect(step([counts(1, LIST), total(2, 592.4)], drawer(3, 290), { drafts: { scale_sales: "falta apuntar el total" } })).toBe(false);
  });

  it("in 300 random orders exactly once: at the entry that leaves nothing missing", () => {
    let seed = 7;
    const next = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    for (let run = 0; run < 300; run++) {
      const plan = [counts(1, LIST.slice(0, 5)), counts(2, LIST.slice(5)), total(3, 592.4), drawer(4, 290), waste(5)].sort(() => next() - 0.5);
      let own: Entry[] = [];
      let closings = 0;
      plan.forEach((e, i) => {
        const state = (["pending", "delivered"] as const)[Math.floor(next() * 2)];
        const now = { ...e, state };
        const before = evening(own);
        own = [...own, now];
        const after = evening(own);
        if (!closesShop(before, after)) return;
        closings += 1;
        expect(after.missing).toEqual([]);
        own = [...own, finish(10 + i)];
      });
      expect([closings, evening(own).missing, evening(own).finishedAt !== null], `run ${run}`).toEqual([1, [], true]);
    }
  });
});
