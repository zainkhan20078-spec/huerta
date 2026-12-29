import { describe, expect, it } from "vitest";
import { careful } from "@/lib/closing/cash";
import { CashDraftSchema, countAgain, countPayload, emptyForm, formOf, nextField, NOTHING, ownSum, readForm, sayCounted, sayFigure, sayOthers, UNKNOWN, type CashDraft } from "@/lib/closing/cash-form";
import { asksOfOthers, howMany, REASONS, silentQuestion } from "@/lib/closing/cash-words";
import { mergedDay } from "@/lib/closing/merge";
import { TillEventSchema } from "@/lib/closing/events";
import type { CashResult, ClosingDay } from "@/lib/closing/types";
import { at, DAY, drawer, entry, total, withDay } from "../../closing/world";

const T = (time: string) => new Date(at(time));
const known: Partial<ClosingDay> = { float: { amount: 100, day: "2026-12-26", after_cash: 0, moved: 0, counted_before: true }, tickets: { count: 3, total: 63, bizum: 13 } };
const till = (more: Partial<ClosingDay> = {}) => ({ day: withDay({ ...known, ...more }).days[1], sellsHere: true, scale: false });
const scaleShop = (more: Partial<ClosingDay> = {}) => ({ ...till({ tickets: { count: 0, total: 0, bizum: 0 }, ...more }), sellsHere: false, scale: true });
const counted: Extract<CashResult, { counted: number }> = {
  status: "short", missing: [], previous_day: "2026-12-26", opening_float: 100, takings: 63, takings_from: "till", card_total: 0, bizum_total: 13, cash_out: 0, cash_in: 0, expected: 150, counted: 142.6,
  difference: -7.4, float_left: 100, after_count: null, without_bizum: null, unsent_sales: 0, counted_at: at("21:08"), made_at: at("21:09"), opening_filled: true, bizum_by_tickets: true,
  card_at: at("21:01"), bizum_at: null, counting_from: at("21:05"), count_id: "00000000-0000-4000-8000-000000000001", versions: 1,
};

describe("what goes to the server", () => {
  it("says of a figure that was filled in that it was, and when the others were typed", () => {
    let form = sayFigure(emptyForm(true), "card", "0", T("21:01"));
    form = sayCounted(sayCounted(form, { total: "1" }, T("21:05")), { total: "150" }, T("21:06"));
    const context = till();
    const payload = countPayload(form, readForm(form, context), form.counted_at!, 100);
    expect(payload).toEqual({
      opening_float: null, opening_filled: true, card_total: 0, card_at: T("21:01").toISOString(), bizum_total: null, bizum_by_tickets: true, float_left: 100,
      counted: 150, counting_from: T("21:05").toISOString(), counted_at: T("21:06").toISOString(),
    });
    // Typed over, it is a number again.
    form = sayFigure(sayFigure(form, "opening", "90", T("21:07")), "bizum", "12,50", T("21:08"));
    expect(countPayload(form, readForm(form, context), form.counted_at!, 100)).toMatchObject({ opening_float: 90, bizum_total: 12.5, bizum_at: T("21:08").toISOString() });
    expect(countPayload(form, readForm(form, context), form.counted_at!, 100)).not.toHaveProperty("bizum_by_tickets");
  });

  it("does not take the tickets' Bizum where the scale sold too, and stores «No lo sé» for typed takings", () => {
    const booking = { id: "b", day_from: DAY, day_to: DAY, has_products: false, made_at: at("21:00"), takings: 50, earlier: [], scales: [] };
    expect(readForm(emptyForm(true), till({ booking })).missing).toContain("el Bizum");
    expect(readForm(emptyForm(true), till({ booking: { ...booking, takings: 0 } })).missing).not.toContain("el Bizum");
    const form = sayFigure(sayCounted(emptyForm(true), { total: "5" }, T("21:00")), "typed", UNKNOWN, T("21:00"));
    const neither = { ...scaleShop(), scale: false };
    const payload = countPayload(form, readForm(form, neither), form.counted_at!, null);
    expect(TillEventSchema.safeParse({ event_id: "00000000-0000-4000-8000-000000000001", shop_id: 1, day: DAY, occurred_at: at("21:00"), kind: "cash_count", payload }).success).toBe(true);
  });

  it("is filled again as it was filled in, in the tablet's own time", () => {
    const form = formOf(counted, 3_600_000);
    expect(form).toMatchObject({ active: "none", total: "142,60", card: "0,00", counted_at: T("20:08").toISOString(), card_at: T("20:01").toISOString(), counting_from: T("20:05").toISOString() });
    expect([form.opening, form.bizum]).toEqual([undefined, undefined]);
    expect(CashDraftSchema.parse(form)).toEqual(form);
  });
});

describe("the tablet's own sum", () => {
  const own = { notInDay: 0, afterInDay: 0, bizum: { notInDay: 0, afterInDay: 0 } };
  const form = sayCounted(sayFigure(emptyForm(true), "card", "0", T("21:01")), { total: "137" }, T("21:06"));

  it("may say that the drawer fits, never that something is missing or over", () => {
    const sum = ownSum(readForm(form, till()), till().day, own);
    expect(sum).toMatchObject({ status: "short", difference: -13 });
    expect(careful(sum, "no_connection")).toMatchObject({ status: "unknown", missing: ["no_connection"], difference: null, expected: null });
    const fits = ownSum(readForm({ ...form, total: "150" }, till()), till().day, own);
    expect(careful(fits, "no_connection")).toBe(fits);
    // A Bizum sale that only this tablet has is in the takings and in the Bizum.
    expect(ownSum(readForm({ ...form, total: "150" }, till()), till().day, { ...own, notInDay: 20, bizum: { notInDay: 20, afterInDay: 0 } })).toMatchObject({ status: "ok", bizum_total: 33 });
  });

  it("nor may the saved result, while anything of its money waits or the answer is an old one", () => {
    const saved = { ...known, cash: counted };
    const paid = entry(5, "cash_movement", { direction: "out", reason: "supplier", amount: 40 });
    const cash = (own: Parameters<typeof mergedDay>[2], connected = true) => mergedDay(withDay(saved), DAY, own, 0, connected).cash;
    expect(cash([])).toMatchObject({ status: "short", difference: -7.4 });
    for (const state of ["held", "pending", "question", "refused"] as const) expect(cash([{ ...paid, state }]), state).toMatchObject({ status: "unknown", missing: ["unsent_entries"] });
    expect(cash([total(6, 50)])).toMatchObject({ status: "unknown" });
    expect(cash([drawer(7, 100, { day: "2026-12-26" })])).toMatchObject({ status: "unknown" });
    // A payment of another week is not this drawer's.
    expect(cash([{ ...paid, event: { ...paid.event, day: "2026-12-20" } } as typeof paid])).toMatchObject({ status: "short" });
    expect(cash([], false)).toMatchObject({ status: "unknown", missing: ["no_connection"] });
  });
});

describe("the cursor", () => {
  const first = { ...till(), day: { ...till().day, float: { amount: null, day: null, after_cash: null, moved: null, counted_before: false } } };
  const next = (form: CashDraft, from: CashDraft["active"], context: Parameters<typeof readForm>[1] = first) => nextField(readForm(form, context), from);

  it("goes on to what nobody has answered, then to the count, and rests where all is said", () => {
    let form = sayFigure(emptyForm(true), "opening", UNKNOWN, T("21:00"));
    expect(next(form, "opening")).toBe("card");
    form = sayFigure(form, "card", NOTHING, T("21:00"));
    // The Bizum is what the tickets say: it is answered.
    expect(next(form, "card")).toBe("total");
    expect(next(form, "card", scaleShop())).toBe("bizum");
    form = sayCounted(form, { total: "100" }, T("21:01"));
    expect(next(form, "card")).toBe("none");
    expect(next(form, "total", scaleShop())).toBe("bizum");
    // Opened again, nothing is overwritten unless it is chosen.
    expect(formOf(counted, 0).active).toBe("none");
  });

  it("«Contar otra vez» begins a new count, and what was in doubt is typed anew", () => {
    const form = { ...formOf(counted, 0), view: "result" as const };
    expect(countAgain(form, false)).toMatchObject({ view: "form", active: "total", total: "142,60", card: "0,00", counting_from: undefined });
    expect(countAgain(form, true)).toMatchObject({ active: "card", card: undefined, total: undefined, counted_at: undefined });
  });
});

it("asks for the piece, and has no two keys of one name", () => {
  expect([howMany(5000), howMany(500), howMany(200), howMany(50)]).toEqual(["¿Cuántos billetes de 50 €?", "¿Cuántos billetes de 5 €?", "¿Cuántas monedas de 2 €?", "¿Cuántas monedas de 0,50 €?"]);
  expect(new Set(REASONS.map((r) => r.label)).size).toBe(REASONS.length);
});

describe("the tablet that does not answer (decision 81)", () => {
  const silent = { ...counted, status: "unknown" as const, difference: null, missing: ["silent_tablet" as const], silent: { since: at("14:10"), count: 1 } };

  it("is asked about in words that also hold for yesterday, and only where nothing else is missing", () => {
    expect(silentQuestion(silent.silent, DAY)).toEqual({ question: "La otra tablet no contesta desde las 14:10. ¿Se ha usado después?", no: "No, después no", yes: "Sí, se ha usado" });
    expect(silentQuestion({ since: at("20:15", "2026-12-26"), count: 2 }, DAY).question).toBe("Hay 2 tablets que no contestan desde el sábado 26 a las 20:15. ¿Se ha usado alguna después?");
    expect([asksOfOthers(silent), asksOfOthers({ ...silent, missing: ["bizum", "silent_tablet"] }), asksOfOthers(counted)]).toEqual([true, false, false]);
  });

  it("the answer goes with the count and its corrections; a new count asks anew", () => {
    const context = till();
    const form = sayOthers(formOf(counted, 0), false, T("21:20"));
    expect(countPayload(form, readForm(form, context), form.counted_at!, 100)).toMatchObject({ others_used: false, others_at: T("21:20").toISOString(), corrects: counted.count_id });
    // One that the count has already is not given again: the server keeps it, and somebody may have put it right since.
    expect(formOf({ ...counted, others_used: false, others_at: at("21:20") }, 0)).toMatchObject({ others_used: undefined, others_at: undefined });
    // That of an entry which never got through was given for it.
    expect(formOf(countPayload(form, readForm(form, context), form.counted_at!, 100), 0)).toMatchObject({ others_used: false, others_at: T("21:20").toISOString() });
    // In the owner's own session the answer says so, and only the answer; the shop's never does.
    const his = sayOthers(form, true, T("21:22"), "00000000-0000-4000-8000-0000000000aa");
    expect(countPayload(his, readForm(his, context), his.counted_at!, 100).answered_in).toBe("00000000-0000-4000-8000-0000000000aa");
    for (const next of [sayOthers(his, false, T("21:23")), countAgain(his, false), sayCounted(his, { total: "1" }, T("21:30"))]) expect(next.answered_in).toBeUndefined();
    expect(countAgain(form, false).others_used).toBeUndefined();
    expect(sayCounted(form, { total: "1" }, T("21:30")).others_used).toBeUndefined();
  });
});
