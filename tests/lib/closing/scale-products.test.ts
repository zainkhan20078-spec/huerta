import { describe, expect, it } from "vitest";
import { ScaleSalesPayloadSchema } from "@/lib/closing/events";
import { knowsProducts } from "@/lib/closing/questions";
import { productsAtStake } from "@/lib/closing/scale-words";
import {
  checkScale,
  draftOf,
  emptyRow,
  mergePasted,
  overview,
  parseAmount,
  parsePasted,
  parseWeight,
  payloadOf,
  priceHint,
  type Booked,
  type FormProduct,
  type FormRow,
  type ScaleForm,
} from "@/lib/closing/scale-products";

/** Money and weights are written with a space that does not break. */
const plain = (text: string | null) => text?.replace(/\u00a0/g, " ") ?? null;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TOMATO: FormProduct = { id: id(1), name: "Tomate Daniela", unit: false, priceCents: 200, offer: null };
const PEAR: FormProduct = { id: id(2), name: "Pera Conferencia", unit: false, priceCents: 300, offer: null };
const COLA: FormProduct = { id: id(3), name: "Cola", unit: true, priceCents: 150, offer: { units: 2, price: 2.8 } };
const byId = new Map([TOMATO, PEAR, COLA].map((p) => [p.id, p]));

const row = (code: string, product: string, qty: string, amount: string, extra: Partial<FormRow> = {}): FormRow => ({ ...emptyRow(), code, product, qty, amount, ...extra });
const sheet = (rows: FormRow[], over: Partial<ScaleForm> = {}): ScaleForm => ({ no: 1, articles: "2", grams: "14,000", amount: "32,00", noProduct: "", discounts: "", returns: "", rows, ...over });
const TWO = () => [row("12", TOMATO.id, "10,000", "20,00"), row("31", PEAR.id, "4", "12")];
const booked: Booked = { id: id(9), day: "2026-12-28", answers: { much_higher: "yes", nonsense: 1 }, scales: [{ no: 1, total: 32, unused: false, wasReset: true, deducts: false, printed: null, rows: [] }] };

describe("what is typed", () => {
  it("reads money and kilos as they are written on a paper, with + and either comma or dot", () => {
    expect([parseAmount("20"), parseAmount("20,5"), parseAmount("1.204,80"), parseAmount("20.50"), parseAmount("282,25+310,15")]).toEqual([2000, 2050, 120480, 2050, 59240]);
    expect([parseWeight("10,000"), parseWeight("4"), parseWeight("0.350"), parseWeight("1.296,140"), parseWeight("10+4,5")]).toEqual([10_000, 4000, 350, 1_296_140, 14_500]);
    expect([parseAmount(""), parseAmount("abc"), parseAmount("1,2,3"), parseAmount("-3"), parseWeight("1,0005")]).toEqual([null, null, null, null, null]);
  });

  it("takes forty pasted lines, with a name in between or tabs from a sheet, and says which it could not read", () => {
    const got = parsePasted("12 10,000 20,00\n31\tPera Conferencia\t4,000\t12,00\n\n15;2,5;4,10 €\nTotal 14,000 32,00\n57 3");
    expect(got.rows).toEqual([
      { code: "12", qty: "10,000", amount: "20,00" },
      { code: "31", qty: "4,000", amount: "12,00" },
      { code: "15", qty: "2,5", amount: "4,10" },
    ]);
    expect(got.skipped).toEqual(["Total 14,000 32,00", "57 3"]);
  });

  it("puts pasted lines into the lines of their codes, and adds the rest", () => {
    const rows = [row("12", TOMATO.id, "", ""), row("31", PEAR.id, "", "")];
    const merged = mergePasted(rows, [{ code: "31", qty: "4", amount: "12" }, { code: "57", qty: "1", amount: "3" }], new Map([["57", "-"]]));
    expect(merged.map((r) => [r.code, r.product, r.qty, r.amount])).toEqual([["12", TOMATO.id, "", ""], ["31", PEAR.id, "4", "12"], ["57", "-", "1", "3"]]);
  });
});

describe("one scale against its paper", () => {
  it("complete and matching: ready, with exactly the printed figures", () => {
    const check = checkScale(sheet(TWO()), 30, byId);
    expect(plain(check.blocker)).toBe("Los dos papeles no dan lo mismo: sobran 2,00 €.");
    const ok = checkScale(sheet(TWO(), { discounts: "2" }), 30, byId);
    expect(ok.blocker).toBeNull();
    expect(ok.products).toMatchObject({ articles: 2, grams: 14_000, amount: 32, discounts: 2 });
    expect(ok.products?.rows).toEqual([
      { product_id: TOMATO.id, code: "12", grams: 10_000, amount: 20 },
      { product_id: PEAR.id, code: "31", grams: 4000, amount: 12 },
    ]);
  });

  it("an empty line of a known code is skipped; a half-typed one, an unknown product and a code twice are said", () => {
    const skipped = checkScale(sheet([...TWO(), row("40", COLA.id, "", "")]), 32, byId);
    expect(skipped.blocker).toBeNull();
    expect(plain(checkScale(sheet([row("12", TOMATO.id, "10,000", "")]), 32, byId).blocker)).toBe("Línea 12: falta el importe.");
    expect(plain(checkScale(sheet([row("12", TOMATO.id, "", "20")]), 32, byId).blocker)).toBe("Línea 12: falta el peso.");
    expect(plain(checkScale(sheet([row("57", "", "1", "3")]), 32, byId).blocker)).toBe("Línea 57: falta decir qué producto es.");
    expect(plain(checkScale(sheet([row("40", COLA.id, "1,5", "3")]), 32, byId).blocker)).toBe("Línea 40: unidades enteras.");
    expect(plain(checkScale(sheet([row("12", TOMATO.id, "1", "2"), row("12", PEAR.id, "1", "3")]), 5, byId).blocker)).toBe("El código 12 está dos veces.");
  });

  it("the same product under two codes is allowed, and pointed out", () => {
    const check = checkScale(sheet([row("12", TOMATO.id, "10", "20"), row("13", TOMATO.id, "4", "12")]), 32, byId);
    expect(check.blocker).toBeNull();
    expect(check.warnings).toEqual(["Tomate Daniela está en dos líneas. Si en el papel son dos, está bien."]);
  });

  it("asks for the printed sums, and says what is missing of them", () => {
    expect(plain(checkScale(sheet(TWO(), { articles: "" }), 32, byId).blocker)).toBe("Falta «Artículos distintos» del papel.");
    expect(plain(checkScale(sheet(TWO(), { amount: "" }), 32, byId).blocker)).toBe("Falta «Suma de importes» del papel.");
    expect(plain(checkScale(sheet(TWO(), { grams: "" }), 32, byId).blocker)).toBe("Falta «Suma de pesos» del papel.");
    expect(plain(checkScale(sheet(TWO(), { articles: "3" }), 32, byId).blocker)).toBe("Falta 1 artículo.");
    expect(plain(checkScale(sheet(TWO(), { articles: "1" }), 32, byId).blocker)).toBe("Sobra 1 artículo.");
    expect(plain(checkScale(sheet(TWO(), { grams: "14,300" }), 32, byId).blocker)).toBe("Los pesos no llegan a la suma del papel: faltan 0,300 kg.");
    expect(plain(checkScale(sheet(TWO(), { amount: "32,65" }), 32.65, byId).blocker)).toBe("Las líneas no llegan a la suma del papel: faltan 0,65 €.");
  });

  it("goods by unit add no weight, and a line not in Huerta goes without a product", () => {
    const check = checkScale(sheet([row("40", COLA.id, "2", "2,80"), row("57", "-", "1", "3", { byUnit: true })], { grams: "", amount: "5,80" }), 5.8, byId);
    expect(check.blocker).toBeNull();
    expect(check.products).toEqual({ articles: 2, amount: 5.8, rows: [{ product_id: COLA.id, code: "40", units: 2, amount: 2.8 }, { code: "57", units: 1, amount: 3 }] });
    expect(check.outsideCents).toBe(300);
  });

  it("the rest is there while typing: articles, grams, cents and what is left of the takings", () => {
    const check = checkScale(sheet([TWO()[0]], { articles: "3", grams: "15,240", amount: "36,35" }), 592.4, byId);
    expect(overview(check, sheet([TWO()[0]], { articles: "3", grams: "15,240", amount: "36,35" }))).toEqual({ articles: 2, grams: 5240, amount: 1635, takings: 57240 });
    // Nothing of the paper typed yet: only the takings are known.
    expect(overview(checkScale(sheet([], { articles: "", grams: "", amount: "" }), 10, byId), sheet([], { articles: "", grams: "", amount: "" }))).toEqual({ articles: null, grams: null, amount: null, takings: 1000 });
  });

  it("a line away from the price of that day is said, and stops nothing", () => {
    expect(plain(priceHint(row("12", TOMATO.id, "10,000", "25,00"), TOMATO))).toBe("Sale a 2,50 €/kg y el precio de ese día era 2,00.");
    expect(priceHint(row("12", TOMATO.id, "10,000", "20,00"), TOMATO)).toBeNull();
    // Two colas: single or at the offer are both right.
    expect([priceHint(row("40", COLA.id, "2", "2,80"), COLA), priceHint(row("40", COLA.id, "2", "3,00"), COLA)]).toEqual([null, null]);
    expect(plain(priceHint(row("40", COLA.id, "2", "4,00"), COLA))).toBe("Sale a 2,00 € la unidad y el precio de ese día era 1,50.");
  });
});

describe("what is sent", () => {
  const draft = { bookingId: booked.id, scales: [sheet(TWO())] };

  it("replaces the total with the same figures and the answers already given", () => {
    const check = checkScale(draft.scales[0], 32, byId);
    const payload = payloadOf(booked, new Map([[1, check.products!]]), {});
    expect(ScaleSalesPayloadSchema.parse(payload)).toEqual(payload);
    expect(payload).toMatchObject({ day_from: "2026-12-28", replaces: booked.id, answers: { much_higher: "yes" } });
    expect(payload.scales).toEqual([{ scale_no: 1, printed_total: 32, was_reset: true, deducts: false, products: check.products }]);
    expect(payload.answers).not.toHaveProperty("nonsense");
  });

  it("more than a tenth on codes nobody knows: the day stays a total", () => {
    const unknown = checkScale(sheet([row("12", TOMATO.id, "10,000", "20,00"), row("57", "-", "4", "12")]), 32, byId);
    expect([unknown.outsideCents, knowsProducts(payloadOf(booked, new Map([[1, unknown.products!]]), {}))]).toEqual([1200, false]);
    const known = checkScale(sheet(TWO()), 32, byId);
    expect(knowsProducts(payloadOf(booked, new Map([[1, known.products!]]), {}))).toBe(true);
  });

  it("keeps an unused scale, and leaves a scale without lines without products", () => {
    const two: Booked = { ...booked, scales: [...booked.scales, { no: 2, total: null, unused: true, wasReset: null, deducts: false, printed: null, rows: [] }, { no: 3, total: 10, unused: false, wasReset: false, deducts: false, printed: null, rows: [] }] };
    const payload = payloadOf(two, new Map(), { unexplained: "accept" });
    expect(payload.scales).toEqual([{ scale_no: 1, printed_total: 32, was_reset: true, deducts: false }, { scale_no: 2, unused: true }, { scale_no: 3, printed_total: 10, was_reset: false, deducts: false }]);
    expect(payload.answers).toEqual({ much_higher: "yes", unexplained: "accept" });
  });
});

describe("what the screen opens with", () => {
  const codes = [{ code: "31", product: PEAR.id }, { code: "102", product: TOMATO.id }, { code: "9", product: COLA.id }, { code: "15", product: TOMATO.id }];

  it("the shop's codes, weighed first and by number, and one blank line", () => {
    const form = draftOf(booked, booked, codes, byId);
    expect(form.bookingId).toBe(booked.id);
    expect(form.scales[0].rows.map((r) => r.code)).toEqual(["15", "31", "102", "9", ""]);
    expect(form.scales[0].articles).toBe("");
  });

  it("the products already there, or those of the total it replaced", () => {
    const before: Booked = {
      ...booked,
      id: id(8),
      scales: [{ ...booked.scales[0], printed: { articles: 2, grams: 14_000, amount: 32, noProduct: null, returns: null, discounts: 2 }, rows: [{ code: "12", plu: null, name: "TOMATE", product: TOMATO.id, operations: 3, grams: 10_000, units: null, amount: 20 }, { code: "57", plu: null, name: null, product: null, operations: null, grams: null, units: 1, amount: 3 }] }],
    };
    const form = draftOf(booked, before, codes, byId);
    expect(form.scales[0]).toMatchObject({ articles: "2", grams: "14,000", amount: "32,00", discounts: "2,00", noProduct: "" });
    expect(form.scales[0].rows.slice(0, 2).map((r) => [r.code, r.product, r.qty, r.amount, r.name, r.operations])).toEqual([["12", TOMATO.id, "10,000", "20,00", "TOMATE", 3], ["57", "-", "1", "3,00", undefined, undefined]]);
  });
});

describe("before a total with products is changed", () => {
  it("says how many go, and what to do", () => {
    expect(productsAtStake(38)).toBe("Este total tiene 38 productos apuntados. Si lo cambias, hay que guardarlos otra vez en Cierre, donde siguen rellenos.");
    expect(productsAtStake(1)).toBe("Este total tiene 1 producto apuntado. Si lo cambias, hay que guardarlo otra vez en Cierre, donde sigue relleno.");
    expect(productsAtStake(0)).toBeNull();
    // Without a network nobody can be asked how many.
    expect(productsAtStake(null)).toBe("Si este total tiene productos apuntados y lo cambias, hay que guardarlos otra vez en Cierre.");
  });
});
