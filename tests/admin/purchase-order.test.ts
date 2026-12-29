import { describe, expect, it } from "vitest";
import type { PurchaseOrder } from "@/lib/buying";
import { purchaseCsv } from "@/lib/purchase/csv";
import { orderingDay } from "@/lib/purchase/day";
import { lineCents, moneyWords, parseBudget } from "@/lib/purchase/money";
import { applyOrder, keepLines, removeLines, type OrderData } from "@/lib/purchase/order";
import type { OrderTotal, PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { countOf, purchaseGroups } from "@/lib/purchase/view";

/** LMO.md section 6: L1 to L4, O1 and O1b, on invented figures. */

// The database's costs with their own tax (IVA and recargo), per kilo.
const RATE: Record<number, number> = { 4: 1.045, 10: 1.114, 21: 1.262 };
const trueCost = (cost: number, iva: number) => Math.round(cost * RATE[iva] * 10_000) / 10_000;

describe("what a line costs", () => {
  it("L1: 8 crates of 6 kg at 1.35, and 2 cases of 12 at 0.90", () => {
    expect([4, 10, 21].map((iva) => lineCents(8, { grams: 6000 }, trueCost(1.35, iva)))).toEqual([6772, 7219, 8178]);
    expect(lineCents(2, { units: 12 }, trueCost(0.9, 21))).toBe(2726);
  });
  it("no price is no price, never 0", () => {
    expect([lineCents(3, { grams: 6000 }, null), lineCents(3, { grams: 6000 }, 0), lineCents(3, { units: null }, 1)]).toEqual([null, null, null]);
  });
});

const total = (cents: number, unpriced = 0, priced = 2): OrderTotal => ({ crates: 47, products: priced + unpriced, cents, priced, unpriced });

describe("the money against the budget", () => {
  const words = (t: OrderTotal, b: number | null) => {
    const w = moneyWords(t, b);
    return [w.main, w.note].map((s) => s?.replace(/\u00a0/g, " ") ?? null);
  };
  it("L2: 655 against 600, 690 and 655", () => {
    expect(words(total(65_500), 600)).toEqual(["655,00 € de 600,00 €", "Te pasas 55,00 €"]);
    expect(words(total(65_500), 690)).toEqual(["655,00 € de 690,00 €", "Quedan 35,00 €"]);
    expect(words(total(65_500), 655)).toEqual(["655,00 € de 655,00 €", "Justo lo previsto"]);
  });
  it("L3: an incomplete total never says what is left", () => {
    expect(words(total(65_500, 1), 690)).toEqual(["Con precio, 655,00 € de 690,00 €", "1 producto sin precio: el total real será mayor"]);
    expect(words(total(65_500, 1), 600)).toEqual(["Con precio, 655,00 € de 600,00 €", "Te pasas al menos 55,00 €"]);
    expect(words(total(65_500, 3), null)).toEqual(["Con precio, 655,00 €", "3 productos sin precio: el total real será mayor"]);
  });
  it("no budget, and no prices at all", () => {
    expect(moneyWords(total(65_500), null)).toMatchObject({ offer: true, note: null });
    expect(moneyWords(total(0, 4, 0), 600).main).toBe("Sin precios de compra todavía");
  });
  it("L5: budgets refused", () => {
    expect(["0", "-5", "abc", ""].map(parseBudget)).toEqual([null, null, null, null]);
    expect(["600", "600,50", " 600 € "].map(parseBudget)).toEqual([600, 600.5, 600]);
  });
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function row(n: number, name: string, crates: number, o: Partial<PurchaseRow> = {}): PurchaseRow {
  return {
    source: "sales", id: id(n), name, category: "Hortaliza", unit: "g", crates, needed: crates * 6000, crateSize: 6000, usualCrates: 9, usualSource: "configured", deltaCrates: crates - 9,
    usualPart: 0, stock: 0, stillToSell: 0, stockByShop: [0], knownStock: 0, stockShown: "full", sold: 1000, openDays: 5, average: 200, weekdayFactor: 0.85, fiestaMultiplier: 1,
    fiestaName: null, expected: 170, safetyBuffer: 1.1, buffered: 187, reasons: ["x"], warnings: [], doubt: null, outOfStockDays: 0, unpublishedCrates: 0, alert: "none",
    bigChange: true, fiestaDate: null, reason: "Se está vendiendo menos", magnitude: Math.abs(crates - 9), ...o,
  };
}
const view = (rows: PurchaseRow[], o: Partial<PurchaseView> = {}): PurchaseView =>
  ({ day: "2026-12-29", today: "2026-12-28", closed: null, shops: [{ id: 1, name: "Tienda 1" }], gaps: { nothingKnown: false }, rows, ...o }) as PurchaseView;
const product = (n: number, name: string, o: Partial<OrderData["products"][number]> = {}): OrderData["products"][number] => ({
  id: id(n), name, category_bracket: "Hortaliza", sold_by: "weight", is_active: true, default_crate_weight_grams: 6000, units_per_case: null, min_units: null, ...o,
});
const order = (lines: PurchaseOrder["lines"] = [], o: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  market_day: "2026-12-29", budget: null, budget_set: false, last_budget: null, last_budget_day: null, updated_at: null, lines, ...o,
});
const line = (n: number, crates: number, calculated: number | null) => ({ product_id: id(n), crates, calculated, written_at: "2026-12-28T20:50:00Z" });
const data = (o: Partial<OrderData> = {}): OrderData => ({ order: order(), costs: [], products: [product(1, "Tomate Daniela"), product(2, "Lechuga"), product(3, "Ajo")], received: [], ...o });
const BOTH = { writing: true, money: true };
const by = (v: PurchaseView, name: string) => v.rows.find((r) => r.name === name)!;

describe("his number over the calculation", () => {
  it("O1: written 6 over 4; 9 marks it, 5 does not", () => {
    const written = data({ order: order([line(1, 6, 4)]) });
    expect(by(applyOrder(view([row(1, "Tomate Daniela", 4)]), written, BOTH), "Tomate Daniela")).toMatchObject({ crates: 6, deltaCrates: -3, bigChange: false, own: { calculated: 4, mine: 6, marked: false } });
    const nine = applyOrder(view([row(1, "Tomate Daniela", 9)]), written, BOTH);
    expect(by(nine, "Tomate Daniela")).toMatchObject({ crates: 6, own: { calculated: 9, marked: true } });
    expect(nine.order!.marked).toEqual(["Tomate Daniela"]);
    expect(by(applyOrder(view([row(1, "Tomate Daniela", 5)]), written, BOTH), "Tomate Daniela")).toMatchObject({ crates: 6, own: { calculated: 5, marked: false } });
  });

  it("no mark once crates of that day have come in, nor when the calculation now agrees with him", () => {
    const written = order([line(1, 6, 2)]);
    expect(by(applyOrder(view([row(1, "Tomate Daniela", 9)]), data({ order: written, received: [id(1)] }), BOTH), "Tomate Daniela").own!.marked).toBe(false);
    expect(by(applyOrder(view([row(1, "Tomate Daniela", 6)]), data({ order: written }), BOTH), "Tomate Daniela").own!.marked).toBe(false);
  });

  it("O1b: kept at 0, at night 4: stays 0, marked, not to buy", () => {
    const night = applyOrder(view([row(2, "Lechuga", 4, { usualCrates: null, deltaCrates: null })]), data({ order: order([line(2, 0, 0)]) }), BOTH);
    expect(by(night, "Lechuga")).toMatchObject({ crates: 0, own: { marked: true } });
    expect(purchaseGroups(night.rows, { list: "order", query: "" })).toEqual([]);
    expect(countOf(night.rows, "review")).toBe(1);
  });

  it("a line set to 0 stays on the list, and rows do not move when he changes a number", () => {
    const rows = [row(1, "Tomate Daniela", 4), row(2, "Lechuga", 5, { magnitude: 5 })];
    const written = applyOrder(view(rows), data({ order: order([line(1, 0, 4), line(2, 99, 5)]) }), BOTH);
    expect(purchaseGroups(written.rows, { list: "order", query: "" })[0].rows.map((r) => [r.name, r.crates])).toEqual([["Tomate Daniela", 0], ["Lechuga", 99]].sort((a, b) => (a[0] === "Lechuga" ? -1 : b[0] === "Lechuga" ? 1 : 0)));
  });

  it("every product can be ordered: one without a figure shows none, never 'buy 0' as calculated", () => {
    const v = applyOrder(view([row(1, "Tomate Daniela", 4)]), data({ order: order([line(3, 2, null)]) }), BOTH);
    expect(by(v, "Ajo")).toMatchObject({ crates: 2, usualCrates: null, deltaCrates: null, stockShown: "unknown", own: { calculated: null, mine: 2 } });
    expect(by(v, "Lechuga")).toMatchObject({ crates: 0, own: { calculated: null, mine: null, cents: null } });
    expect(v.order!.total).toMatchObject({ crates: 6, products: 2, priced: 0, unpriced: 2 });
  });

  it("a product off sale keeps his line; packaged goods are not offered here", () => {
    const products = [product(1, "Tomate Daniela"), product(3, "Ajo", { is_active: false }), product(2, "Cola", { sold_by: "unit" })];
    expect(applyOrder(view([]), data({ products, order: order([line(3, 2, 1)]) }), BOTH).rows.map((r) => r.name).sort()).toEqual(["Ajo", "Tomate Daniela"]);
    expect(applyOrder(view([]), data({ products }), BOTH).rows.map((r) => r.name)).toEqual(["Tomate Daniela"]);
  });

  it("L4: a price of more than two weeks ago says its date", () => {
    const cost = (day: string) => [{ product_id: id(1), cost_per_kg: 1, cost_per_unit: null, iva_percent: 4 as const, units_per_case: null, true_cost: 1.045, crates: 3, day }];
    const old = (day: string) => by(applyOrder(view([row(1, "Tomate Daniela", 4)]), data({ costs: cost(day) }), BOTH), "Tomate Daniela").own!.oldCostDay;
    expect([old("2026-12-14"), old("2026-12-13")]).toEqual([null, "2026-12-13"]);
  });

  it("the budget: of the day, the last one, none on purpose, never said", () => {
    const of = (o: Partial<PurchaseOrder>) => applyOrder(view([]), data({ order: order([], o) }), BOTH).order!.budget;
    expect(of({ budget: 600, budget_set: true, last_budget: 500 })).toEqual({ amount: 600, from: "day" });
    expect(of({ last_budget: 500, last_budget_day: "2026-12-28" })).toEqual({ amount: 500, from: "last", day: "2026-12-28" });
    expect(of({ budget_set: true, last_budget: 500 })).toEqual({ amount: null, from: "none" });
    expect(of({})).toEqual({ amount: null, from: "unsaid" });
  });

  it("with the switches off nothing is touched", () => {
    const v = view([row(1, "Tomate Daniela", 4)]);
    expect(applyOrder(v, data({ order: order([line(1, 6, 4)]) }), { writing: false, money: false })).toBe(v);
    expect(applyOrder(v, data({ order: order([line(1, 6, 4)]) }), { writing: false, money: true }).rows).toMatchObject([{ crates: 4 }]);
  });

  it("'Dejar el pedido así' writes what is not his, zeros included; 'Quitar mis cantidades' takes only his", () => {
    const v = applyOrder(view([row(1, "Tomate Daniela", 4)]), data({ order: order([line(3, 2, null)]) }), BOTH);
    expect(keepLines(v.rows, () => "t").map((l) => [l.product_id, l.crates, l.calculated])).toEqual([[id(1), 4, 4], [id(2), 0, null]]);
    expect(removeLines(v.rows, () => "t").map((l) => [l.product_id, l.crates])).toEqual([[id(3), null]]);
  });
});

describe("which day opens while he writes", () => {
  const at = (iso: string, writtenToday = false) => orderingDay(new Date(iso), { writtenToday, opens: (day) => day !== "2027-01-01" && day !== "2027-01-03" });
  it("today before 9, until 12 with his order, else the next opening day", () => {
    expect(at("2026-12-29T07:59:00+01:00")).toBe("2026-12-29");
    expect(at("2026-12-29T09:00:00+01:00")).toBe("2026-12-30");
    expect(at("2026-12-29T11:59:00+01:00", true)).toBe("2026-12-29");
    expect(at("2026-12-29T12:00:00+01:00", true)).toBe("2026-12-30");
    expect(at("2026-12-31T21:50:00+01:00")).toBe("2027-01-02");
    expect(orderingDay(new Date("2026-12-29T21:00:00+01:00"), { writtenToday: false, opens: () => false })).toBe("2026-12-29");
  });
});

describe("the usual order on his screen", () => {
  it("with no sales anywhere each line says whose usual order it is", () => {
    const v = view([row(1, "Tomate Daniela", 9), row(2, "Lechuga", 3)], { gaps: { nothingKnown: true } as PurchaseView["gaps"] });
    const out = applyOrder(v, data({ usual: { [id(1)]: { crates: 9, average: 9, bought: 4, of: 4 } }, byHand: { [id(2)]: 3 } }), BOTH);
    expect([by(out, "Tomate Daniela").reason, by(out, "Lechuga").reason]).toEqual(["Pedido habitual, 4 de 4 martes", "Pedido habitual, puesto por ti"]);
  });
});

describe("no data", () => {
  it("is an empty cell in the CSV, never 'buy 0'", () => {
    const v = applyOrder(view([], { counted: [], stockUnknownIn: [], adjusted: false }), data(), BOTH);
    const cells = purchaseCsv(v.rows, { view: v }).split(/\r?\n/)[1].split(";");
    expect([cells[3], cells[4], cells[11], cells[13]]).toEqual(["", "", "", ""]);
  });
});

describe("what was not known when he wrote", () => {
  it("cannot have moved: no mark", () => {
    const v = applyOrder(view([row(1, "Tomate Daniela", 9)]), data({ order: order([line(1, 2, null)]) }), BOTH);
    expect(by(v, "Tomate Daniela")).toMatchObject({ crates: 2, own: { calculated: 9, marked: false } });
  });
});
