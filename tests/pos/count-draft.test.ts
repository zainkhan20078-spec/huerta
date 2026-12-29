import { describe, expect, it } from "vitest";
import {
  answered,
  countedToast,
  answerWords,
  countedText,
  countList,
  countPayload,
  countRows,
  countsProgress,
  crateOf,
  emptyCountDraft,
  gramsOfQuarters,
  isOdd,
  mergeCounts,
  unanswered,
  withoutSent,
  type CountAnswer,
  type CountDraft,
  type RowsInput,
} from "@/lib/closing/count-draft";
import { CountsPayloadSchema, TillEventRequestSchema } from "@/lib/closing/events";
import type { ClosingDay, ClosingInfo } from "@/lib/closing/types";
import type { Product } from "@/lib/contracts";
import { padValue, press } from "@/lib/pos/pad";

/** What "Qué queda" keeps, shows, sends and asks (H.md, acceptance tests 11 to 14 and 18). */

const DAY = "2026-12-28";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n: number, name: string, crate: number, category: Product["category_bracket"] = "Fruta"): Product => ({
  id: uuid(n),
  name,
  category_bracket: category,
  image_url: null,
  default_crate_weight_grams: crate,
  current_retail_price_per_kg: 1,
  is_promo: false,
  is_active: true,
  updated_at: "2026-12-01T00:00:00Z",
});
const NARANJA = product(1, "Naranja", 15_000);
const PLATANO = product(2, "Plátano de Canarias", 18_000);
const LECHUGA = product(3, "Lechuga", 8_000, "Verdura");
const TOMATE = product(4, "Tomate Daniela", 6_000, "Hortaliza");
const PRODUCTS = [NARANJA, PLATANO, LECHUGA, TOMATE];
const LIST = PRODUCTS.map((p) => p.id);

const day = (over: Partial<ClosingDay> = {}): ClosingDay => ({
  day: DAY,
  state: "not_yet",
  finished_at: null,
  count_list: null,
  to_count: 4,
  counted: [],
  waste: [],
  booking: null,
  cash: { status: "none", cash_in: 0, cash_out: 0 },
  float: { amount: null, day: null, after_cash: null, counted_before: false },
  movements: [],
  tickets: { count: 0, total: 0, bizum: 0 },
  ...over,
});
const info = (over: Partial<ClosingInfo> = {}): ClosingInfo => ({
  today: DAY,
  previous_day: "2026-12-27",
  opening_days_set: true,
  days: [day({ day: "2026-12-27" }), day()],
  count_candidates: LIST,
  counted_before: [],
  waiting: [],
  crate_grams: [],
  days_without_total: [],
  scale_totals: [],
  ...over,
});
const NOW = new Date("2026-12-28T19:45:00Z");
let n = 100;
const answer = (p: Product, grams: number, quarters: number | null, at = NOW.toISOString()): CountAnswer => ({ id: uuid((n += 1)), product_id: p.id, grams, quarters, at });
const rows = (over: Partial<RowsInput> = {}) =>
  countRows({ day: day(), info: info(), draft: emptyCountDraft, products: PRODUCTS, now: NOW, wrongBy: 0, tillOn: true, mine: new Set(), ...over });

describe("crates to grams (test 11)", () => {
  it("rounds half up", () => {
    expect([gramsOfQuarters(1, 625), gramsOfQuarters(2, 625), gramsOfQuarters(3, 15_000)]).toEqual([156, 313, 11_250]);
    expect([12, 22, 48].map((q) => gramsOfQuarters(q, 6_000))).toEqual([18_000, 33_000, 72_000]);
  });

  it("takes 100 crates and no more on the pad", () => {
    expect(padValue("100", "crates")).toBe(400);
    expect(press("10", "1", "crates").refused).toBe("Como mucho 100 cajas.");
    expect(press("500", "1", "kg").refused).toBe("Como mucho 5.000 kg.");
  });

  it("uses what the last delivery's crates weigh, and nothing where that is no crate", () => {
    expect(crateOf(NARANJA, info())).toBe(15_000);
    expect(crateOf(NARANJA, info({ crate_grams: [{ product_id: NARANJA.id, grams: 12_000 }] }))).toBe(12_000);
    expect(crateOf(product(9, "Mal", 0), info())).toBeNull();
  });

  it("says a quarter crate as it was tapped, whatever a crate weighs now (test 18)", () => {
    expect(answerWords({ grams: 2_500, quarters: 1 })).toBe("¼ caja");
    expect(answerWords({ grams: 0, quarters: 0 })).toBe("nada");
    expect(answerWords({ grams: 33_000, quarters: 22 })).toBe("5 ½ cajas");
    expect(answerWords({ grams: 8_350, quarters: null })).toBe("8,350 kg");
  });
});

describe("the evening's products (test 12)", () => {
  it("is one walk: by category, then by name", () => {
    expect(rows().map((r) => r.product.name)).toEqual(["Naranja", "Plátano de Canarias", "Tomate Daniela", "Lechuga"]);
  });

  it("keeps the products of the first tap when the candidates change", () => {
    const draft = answered(emptyCountDraft, LIST, answer(NARANJA, 7_500, 2));
    const later = info({ count_candidates: [LECHUGA.id] });
    expect(countList(day(), later, draft, PRODUCTS)).toEqual(LIST);
    expect(countedText(rows({ info: later, draft }))).toBe("1 de 4");
  });

  it("lets the server's list win once a count is stored, and drops a withdrawn product", () => {
    expect(countList(day({ count_list: [LECHUGA.id, uuid(77)] }), info(), emptyCountDraft, PRODUCTS)).toEqual([LECHUGA.id]);
  });

  it("puts a product of 'Contar otro' after the list, counted or not", () => {
    const only = info({ count_candidates: [NARANJA.id] });
    const draft = { ...emptyCountDraft, extra: [TOMATE.id] };
    expect(rows({ info: only, draft }).map((r) => [r.product.name, r.listed])).toEqual([["Naranja", true], ["Tomate Daniela", false]]);
    expect(countedText(rows({ info: only, draft }))).toBe("0 de 1");
    expect(countedText(rows({ info: only, draft: answered(draft, [NARANJA.id], answer(TOMATE, 0, 0)) }))).toBe("0 de 1, y 1 más");
  });
});

describe("another tablet, and a count that is old", () => {
  const counted = { product_id: NARANJA.id, grams: 30_000, units: null, quarters: 8, counted_at: "2026-12-28T16:30:00Z" };

  it("shows a colleague's count with its hour, this tablet's own without", () => {
    const d = day({ counted: [counted] });
    expect(rows({ day: d })[0]).toMatchObject({ chosen: { quarters: 8 }, note: "Contado a las 17:30" });
    expect(rows({ day: d, mine: new Set([NARANJA.id]) })[0].note).toBeNull();
  });

  it("lets the later tap stand", () => {
    const d = day({ counted: [counted] });
    const earlier = answered(emptyCountDraft, LIST, answer(NARANJA, 0, 0, "2026-12-28T16:00:00Z"));
    const later = answered(emptyCountDraft, LIST, answer(NARANJA, 0, 0, "2026-12-28T17:00:00Z"));
    expect(rows({ day: d, draft: earlier })[0].chosen?.quarters).toBe(8);
    expect(rows({ day: d, draft: later })[0].chosen?.quarters).toBe(0);
  });

  it("asks again where the scale has sold for more than two hours since", () => {
    const d = day({ counted: [counted] });
    expect(rows({ day: d, tillOn: false })[0]).toMatchObject({ chosen: null, note: "A las 17:30: 2 cajas. Cuenta otra vez." });
    expect(rows({ day: { ...d, finished_at: "2026-12-28T19:00:00Z" }, tillOn: false })[0].chosen).not.toBeNull();
  });
});

describe("what goes to the server (test 13)", () => {
  it("sends the last answer of each product, then another entry with a new id", () => {
    let draft: CountDraft = emptyCountDraft;
    for (const [grams, quarters] of [[0, 0], [9_000, 2], [18_000, 4]] as const) draft = answered(draft, LIST, answer(PLATANO, grams, quarters));
    const first = countPayload(draft, LIST)!;
    expect(first.items.map((i) => [i.grams, i.quarters])).toEqual([[18_000, 4]]);
    expect(CountsPayloadSchema.parse(first).list).toEqual(LIST);

    const rest = withoutSent(draft, draft.answers);
    expect(countPayload(rest, LIST)).toBeNull();
    const second = countPayload(answered(rest, LIST, answer(PLATANO, 36_000, 8)), LIST)!;
    expect(second.items[0].id).not.toBe(first.items[0].id);
  });

  it("leaves the list out when only another product was counted", () => {
    const draft = answered({ ...emptyCountDraft, extra: [TOMATE.id] }, [NARANJA.id], answer(TOMATE, 0, 0));
    expect(countPayload(draft, [NARANJA.id])!.list).toBeUndefined();
  });

  it("keeps an answer typed after the ones that were sent", () => {
    const first = answered(emptyCountDraft, LIST, answer(NARANJA, 0, 0));
    const more = answered(first, LIST, answer(PLATANO, 0, 0));
    expect(withoutSent(more, first.answers).answers.map((a) => a.product_id)).toEqual([PLATANO.id]);
    expect(unanswered(more, PLATANO.id).answers).toEqual(first.answers);
  });

  it("makes an entry the tablet's queue takes, with typed kilos and a confirmed answer", () => {
    const draft = answered(emptyCountDraft, LIST, { ...answer(NARANJA, 8_350, null), confirmed: true });
    const event = TillEventRequestSchema.parse({ event_id: uuid(1), kind: "counts", shop_id: 1, day: DAY, occurred_at: NOW.toISOString(), sent_at: NOW.toISOString(), unsent_sales: 0, payload: countPayload(draft, LIST) });
    expect(event.kind === "counts" && event.payload.items[0]).toMatchObject({ grams: 8_350, answers: { far_off: "yes" } });
    expect(event.kind === "counts" && event.payload.items[0].quarters).toBeUndefined();
  });

  it("counts as progress of the day", () => {
    const draft = answered(emptyCountDraft, LIST, answer(NARANJA, 0, 0));
    const event = { event_id: uuid(1), kind: "counts" as const, shop_id: 1, day: DAY, occurred_at: NOW.toISOString(), payload: countPayload(draft, LIST)! };
    expect(countsProgress(mergeCounts(day(), event as never))).toEqual({ status: "partial", figure: "1 de 4" });
  });
});

describe("¿Seguro? (test 14)", () => {
  const row = { shop_id: 1 as const, product_id: NARANJA.id, remaining_grams: 40_000, remaining_crates: 0 };
  const facts = { product_id: NARANJA.id, crate: 10_000, row, info: info(), day: day(), tillOn: true };

  it("asks about Nada over 40 kg with the till on, never where the scale sells", () => {
    expect(isOdd(0, facts)).toBe(true);
    expect(isOdd(0, { ...facts, tillOn: false, row: { ...row, basis: "none" as const } })).toBe(false);
    expect(isOdd(2_500, { ...facts, info: info({ counted_before: [NARANJA.id] }) })).toBe(true);
  });

  it("takes crates waiting for their price into account", () => {
    expect(isOdd(40_000, { ...facts, row: { ...row, remaining_grams: 10_000 }, info: info({ waiting: [{ product_id: NARANJA.id, quantity: 30_000 }] }) })).toBe(false);
  });

  it("asks nothing where a crate's weight is unusable", () => {
    expect(isOdd(0, { ...facts, crate: null })).toBe(false);
  });
});

describe("a second count of the same evening", () => {
  it("is not asked about on the tablet: the row would hold the first answer, not the record", () => {
    const counted = { product_id: NARANJA.id, grams: 0, units: null, quarters: 0, counted_at: NOW.toISOString() };
    const row = { shop_id: 1 as const, product_id: NARANJA.id, remaining_grams: 0, remaining_crates: 0 };
    const facts = { product_id: NARANJA.id, crate: 10_000, row, info: info(), tillOn: true };
    expect(isOdd(60_000, { ...facts, day: day({ counted: [counted] }) })).toBe(false);
    expect(isOdd(0, { ...facts, row: { ...row, remaining_grams: 40_000 }, day: day() })).toBe(true);
  });
});

describe("the rows and the total agree in a shop on its scale", () => {
  const at = "2026-12-28T16:30:00Z";
  const counted = [NARANJA, PLATANO].map((p) => ({ product_id: p.id, grams: 5_000, units: null, quarters: null, counted_at: at }));
  const d = day({ counted, count_list: [NARANJA.id, PLATANO.id], to_count: 2 });
  const filled = (of: ClosingDay, tillOn: boolean) => countedText(rows({ day: of, tillOn }));

  it("counts as done only what a row still shows", () => {
    expect(filled(d, false)).toBe("0 de 2");
    expect(countsProgress(d, { now: NOW, tillOn: false })).toEqual({ status: "todo", figure: null });
    const one = { ...d, counted: [counted[0], { ...counted[1], counted_at: NOW.toISOString() }] };
    expect(filled(one, false)).toBe("1 de 2");
    expect(countsProgress(one, { now: NOW, tillOn: false })).toEqual({ status: "partial", figure: "1 de 2" });
  });

  it("keeps every count with the till on, once the shop is closed, and where nobody gives the hour (Cierre, the message)", () => {
    const done = { status: "done", figure: "2 de 2" };
    expect(countsProgress(d, { now: NOW, tillOn: true })).toEqual(done);
    expect(countsProgress({ ...d, finished_at: at }, { now: NOW, tillOn: false })).toEqual(done);
    expect(countsProgress(d)).toEqual(done);
  });
});

describe("what is said after «Listo»", () => {
  it("names how many, and that they wait without a network", () => {
    expect(countedToast(1, true)).toBe("Contado 1 producto.");
    expect(countedToast(8, true)).toBe("Contados 8 productos.");
    expect(countedToast(8, false)).toBe("Contados 8 productos. Se envían cuando vuelva la conexión.");
  });
});
