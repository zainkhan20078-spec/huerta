import { describe, expect, it } from "vitest";
import { buildCsv, csvEur, csvQuantity, guardText } from "@/lib/csv";
import { buildDayClose, type DayCloseRaw } from "@/lib/day-close/build";
import { formatEur } from "@/lib/money";
import { dayCloseCsv, dayCloseFileName } from "@/lib/day-close/csv";
import { defaultCloseDay, longDay, parseDayParam } from "@/lib/day-close/day";
import type { DayCloseProduct, Figures } from "@/lib/day-close/types";
import { filterProducts, NO_FILTER, sortProducts, sumFigures, tableTotals, type TableFilter } from "@/lib/day-close/view";
import { normalizeShops } from "@/lib/shops";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";

const stock = (shop_id: number, product_id: string, over: Partial<DayCloseRaw["stock"][number]> = {}) => ({
  shop_id,
  product_id,
  opening_grams: 0,
  received_grams: 0,
  transfer_in_grams: 0,
  transfer_out_grams: 0,
  sold_grams: 0,
  waste_grams: 0,
  closing_grams: 0,
  ...over,
});

const sale = (shop_id: number, product_id: string, grams: number, revenue: number, margin: number, over: Partial<DayCloseRaw["sales"][number]> = {}) => ({
  product_id,
  product_name: product_id === A ? "Limón" : "=Melón",
  category_bracket: "Fruta",
  shop_id,
  grams_sold: grams,
  revenue,
  cost_eur: 0,
  gross_margin_eur: margin,
  lines_without_cost: 0,
  cost_known_revenue: revenue,
  ...over,
});

/** Two products: A sells in shops 1 and 2 with a known margin; B has no cost. */
function raw(over: Partial<DayCloseRaw> = {}): DayCloseRaw {
  return {
    sales: [
      sale(1, A, 1_000, 2.0, 0.66),
      sale(2, A, 500, 1.0, 0.33),
      sale(1, B, 250, 1.0, 0, { lines_without_cost: 1, cost_known_revenue: 0 }),
    ],
    // Shop margins are rounded once per shop, so they need not equal the sum of the rows.
    daily: [
      { shop_id: 1, tickets: 2, line_items: 2, revenue: 3, avg_basket: 1.5, gross_margin_eur: 0.67 },
      { shop_id: 2, tickets: 1, line_items: 1, revenue: 1, avg_basket: 1, gross_margin_eur: 0.33 },
    ],
    spoilage: [],
    price_mismatches: [],
    payments: [
      { shop_id: 1, payment_method: "cash", tickets: 2, total: 3 },
      { shop_id: 2, payment_method: "card", tickets: 1, total: 1 },
    ],
    closures: [],
    closingDays: [],
    price_differences: [],
    // Shops 3 and 7 had no sales on the day; their products arrived before it.
    currency: {
      shops: [
        { shop_id: 1, gap_before: null, gap_on_day: false },
        { shop_id: 2, gap_before: null, gap_on_day: false },
        { shop_id: 3, gap_before: null, gap_on_day: true },
        { shop_id: 7, gap_before: null, gap_on_day: true },
      ],
      since: [
        { shop_id: 7, product_id: A, day: "2027-01-01" },
        { shop_id: 3, product_id: A, day: "2027-01-01" },
        { shop_id: 3, product_id: B, day: "2027-01-01" },
      ],
    },
    late_sales: [],
    stock: [
      stock(1, A, { opening_grams: 5_000, sold_grams: 1_000, closing_grams: 4_000 }),
      stock(2, A, { opening_grams: 400, sold_grams: 500, closing_grams: -100 }),
      stock(1, B, { opening_grams: 250, sold_grams: 250, closing_grams: 0 }),
    ],
    other_movements: [],
    received_records: [],
    transfer_records: [],
    unpublished: [],
    products: [
      { id: A, name: "Limón", category_bracket: "Fruta", default_crate_weight_grams: 10_000 },
      { id: B, name: "=Melón", category_bracket: "Hortaliza", default_crate_weight_grams: 8_000 },
    ],
    ...over,
  };
}

const view = (over: Partial<DayCloseRaw> = {}) => buildDayClose("2027-02-01", normalizeShops([{ id: 1, name: "Delicias" }]), raw(over));
const byName = (products: readonly DayCloseProduct[], name: string) => products.find((p) => p.name === name) as DayCloseProduct;

describe("CSV for Spanish Excel", () => {
  it.each(["=1+1", "+34 976 000 000", "-Oferta", "@SUM(A1)", " =HYPERLINK(\"x\")", "\t=1", "\r=1", "\n@x", "＝1", "＠x", "  -2"])(
    "keeps %j as text",
    (value) => {
      expect(guardText(value).startsWith("'")).toBe(true);
    },
  );

  it.each(["Tomate Daniela", "Uva (blanca) 2ª", "Pimiento - Rojo", "a=b", "Melón"])("leaves %j alone", (value) => {
    expect(guardText(value)).toBe(value);
  });

  it("drops control characters", () => {
    expect(guardText("Pera\u0000\u0007 Conferencia")).toBe("Pera Conferencia");
    expect(guardText("\u0001=1")).toBe("'=1");
  });

  it("writes BOM, ';', CRLF, decimal commas, quoted text and unguarded numbers", () => {
    const csv = buildCsv([["Nombre; \"raro\"", csvQuantity({ amount: -1_250, unit: "g" }), csvEur(123_456_789), null, csvQuantity({ amount: -0, unit: "g" })]]);
    expect(csv).toBe('\uFEFF"Nombre; ""raro""";-1,250;1234567,89;;0,000\r\n');
  });
});

describe("day-close view model", () => {
  it("adds shops up and keeps the unknown margin apart", () => {
    const v = view();
    const a = byName(v.products, "Limón");
    expect(a.total).toMatchObject({ opening: 5_400, sold: 1_500, closing: 3_900, difference: 0, revenueCents: 300, marginCents: 99 });
    expect(a.negative).toEqual([1]);
    expect(byName(v.products, "=Melón").total.marginCents).toBeNull();
    expect(v.shops.map((s) => s.name)).toEqual(["Delicias", "Shop 2", "Shop 3"]);
    expect(v.summary.total).toMatchObject({ revenueCents: 400, tickets: 3, marginCents: 100, cashCents: 300, cardCents: 100, paidCents: 400, paidTickets: 3 });
    expect(v.shops.map((s) => [s.state, s.verdict])).toEqual([
      ["detail", "balanced"],
      ["detail", "balanced"],
      ["missing", "unchecked"],
    ]);
    expect(v.checks).toMatchObject({ verdict: "unchecked", rowsChecked: 3, rowsWithDifference: 0 });
  });

  it("keeps a shop id outside 1..3 rather than dropping its stock", () => {
    const v = view({ stock: [...raw().stock, stock(7, A, { opening_grams: 10, closing_grams: 10 })] });
    expect(v.shops.map((s) => s.id)).toEqual([1, 2, 3, 7]);
    const a = byName(v.products, "Limón");
    expect(a.shops[3].closing).toBe(10);
    // Without sales data its stock is unknown and not added to the total.
    expect(a.stock[3]).toEqual({ opening: true, closing: false });
    expect(a.total.closing).toBe(3_900);
    expect(a.coverage).toEqual({ opening: "all", closing: "partial" });
  });

  it("keeps today's stock for a shop that has not sold yet: today never counts against it", () => {
    const rows = raw({ stock: [...raw().stock, stock(3, A, { opening_grams: 70, closing_grams: 70 })] });
    const today = buildDayClose("2027-02-01", normalizeShops([]), rows, { openDay: true });
    const a = byName(today.products, "Limón");
    expect(a.stock[2]).toEqual({ opening: true, closing: true });
    expect(a.total.closing).toBe(3_970);
    expect(today.shops.map((s) => s.salesKnown)).toEqual([true, true, false]);
  });

  it("shows no stock, total or judgement for stock it cannot know", () => {
    const rows = raw({
      stock: [...raw().stock, stock(3, B, { opening_grams: 1_000, waste_grams: 600, closing_grams: 400 })],
      currency: { ...raw().currency, shops: raw().currency.shops.map((s) => (s.shop_id === 3 ? { ...s, gap_before: "2027-01-31" } : s)) },
    });
    const melon = byName(view(rows).products, "=Melón");
    expect(melon.stock[2]).toEqual({ opening: false, closing: false });
    expect(melon.coverage).toEqual({ opening: "partial", closing: "partial" });
    // 600 g of 1000 would be high waste; on unknown stock it is only listed.
    expect(melon.highWaste).toEqual([]);
    expect(melon.wasteUnjudged).toEqual([2]);
    const only3 = view({ ...rows, stock: rows.stock.filter((s) => s.shop_id === 3 && s.product_id === B), sales: [] });
    expect(byName(only3.products, "=Melón").coverage).toEqual({ opening: "none", closing: "none" });
  });

  it("calls a day without sales closed on a holiday, not missing", () => {
    const v = view({ sales: [], daily: [], payments: [], stock: [stock(1, A, { opening_grams: 100, closing_grams: 100 })], closures: ["Año Nuevo"] });
    expect(v.shops.map((s) => [s.state, s.closure, s.verdict])).toEqual([
      ["closed", "Año Nuevo", "balanced"],
      ["closed", "Año Nuevo", "balanced"],
      ["closed", "Año Nuevo", "balanced"],
    ]);
  });

  it("reports a money gap between the till headers and the lines", () => {
    const v = view({ payments: [{ shop_id: 1, payment_method: "cash", tickets: 2, total: 2.99 }, { shop_id: 2, payment_method: "card", tickets: 1, total: 1 }] });
    expect(v.checks).toMatchObject({ verdict: "unbalanced", moneyGaps: [{ shopIndex: 0, revenueCents: 300, paidCents: 299, tickets: 2, paidTickets: 2 }] });
  });

  it("finds products without accents, by category, by shop and by incidents", () => {
    const { products } = view();
    const names = (filter: Partial<TableFilter>) => filterProducts(products, { ...NO_FILTER, ...filter }).map((p) => p.name);
    expect(names({ query: "limon" })).toEqual(["Limón"]);
    expect(names({ category: "Hortaliza" })).toEqual(["=Melón"]);
    expect(names({ scope: 1 })).toEqual(["Limón"]);
    expect(names({ onlyIssues: true, scope: 0 })).toEqual(["=Melón"]); // sold out in shop 1
    expect(names({ onlyIssues: true, scope: 1 })).toEqual(["Limón"]); // negative in shop 2
    expect(names({ scope: 2 })).toEqual([]);
  });

  it("sorts either way, with unknown margins always last", () => {
    const { products } = view();
    const names = (direction: "asc" | "desc") => sortProducts(products, "all", "margin", direction).map((p) => p.name);
    expect(names("desc")).toEqual(["Limón", "=Melón"]);
    expect(names("asc")).toEqual(["Limón", "=Melón"]);
    expect(sortProducts(products, "all", "closing", "asc").map((p) => p.name)).toEqual(["=Melón", "Limón"]);
  });

  it("totals the rows shown, with the nightly margin when nothing is filtered", () => {
    const v = view();
    const all = tableTotals(v, v.products, NO_FILTER);
    expect(all.figures).toMatchObject({ sold: 1_750, revenueCents: 400, marginCents: 100 });
    expect(all.rowMarginCents).toBe(99); // 66 + 33 from the rows; the report rounds once per shop
    const shop1 = tableTotals(v, v.products, { ...NO_FILTER, scope: 0 });
    expect(shop1.figures.marginCents).toBe(67);
    const filtered = tableTotals(v, filterProducts(v.products, { ...NO_FILTER, query: "lim" }), { ...NO_FILTER, query: "lim" });
    expect(filtered).toMatchObject({ rowMarginCents: null, figures: { marginCents: 99, revenueCents: 300 } });
  });

  it("keeps a margin unknown only when nothing sold has a cost", () => {
    const f = (marginCents: number | null, revenueCents: number): Figures => ({ ...sumFigures([]), marginCents, revenueCents });
    expect(sumFigures([f(null, 100), f(0, 0)]).marginCents).toBeNull();
    expect(sumFigures([f(null, 100), f(20, 100)]).marginCents).toBe(20);
    expect(sumFigures([f(0, 0)]).marginCents).toBe(0);
  });
});

describe("day-close CSV", () => {
  it("writes one row per product with every shop and a total, numbers in Spanish format", () => {
    const v = view();
    const lines = dayCloseCsv(v, v.products, NO_FILTER).slice(1).split("\r\n");
    const header = lines[0].split(";");
    expect(header.slice(0, 4)).toEqual(['"Producto"', '"Categoría"', '"Unidad"', '"Delicias · Stock inicial"']);
    expect(header.at(-1)).toBe('"Tiendas sin stock conocido"');
    expect(header).toHaveLength(3 + 4 * 11 + 1);
    const column = (line: string, name: string) => line.split(";")[header.indexOf(`"${name}"`)];
    const lemon = lines.find((l) => l.startsWith('"Limón"')) as string;
    expect(column(lemon, "Delicias · Stock final")).toBe("4,000");
    expect(column(lemon, "Shop 2 · Stock final")).toBe("-0,100");
    // Shop 3 had lemons delivered and has no sales data: its unknown cells are empty, not 0,
    // and the total says so.
    expect(column(lemon, "Shop 3 · Vendido")).toBe("");
    expect(column(lemon, "Shop 3 · Ventas (€)")).toBe("");
    expect(column(lemon, "Shop 3 · Stock final")).toBe("");
    expect(column(lemon, "Total (sin Shop 3) · Ventas (€)")).toBe("3,00");
    const melon = lines.find((l) => l.includes("Melón")) as string;
    expect(melon.startsWith('"\'=Melón";')).toBe(true);
    expect(column(melon, "Total (sin Shop 3) · Margen (€)")).toBe("");
    const total = lines[3];
    expect(total.startsWith('"TOTAL";;"kg";')).toBe(true);
    expect(column(total, "Total (sin Shop 3) · Vendido")).toBe("1,750");
    expect(column(total, "Total (sin Shop 3) · Margen (€)")).toBe("1,00"); // the nightly report's
    expect(column(total, "Shop 3 · Vendido")).toBe("");
    expect(lines.at(-1)).toBe("");
  });

  it("adds a column for every movement kind without one of its own", () => {
    const v = view({ other_movements: [{ shop_id: 1, product_id: A, kind: "shelf_count", grams: -20 }] });
    const lines = dayCloseCsv(v, v.products, NO_FILTER).split("\r\n");
    expect(lines[0]).toContain('"Delicias · Otro movimiento: shelf_count"');
    expect(lines.find((l) => l.startsWith('"Limón"'))).toContain(";-0,020;");
  });

  it("names a filtered download as such", () => {
    expect(dayCloseFileName("2027-02-01", false)).toBe("cierre-2027-02-01.csv");
    expect(dayCloseFileName("2027-02-01", true)).toBe("cierre-2027-02-01-filtrado.csv");
  });
});

describe("the day in kilos and the review list", () => {
  it("adds up each shop whose figures are all known, and names the ones it leaves out", () => {
    const v = view();
    for (const [i, s] of v.kilos.shops.entries()) {
      if (s.opening === null || s.sold === null || s.closing === null) continue;
      expect(s.opening + s.received + s.transferIn - s.transferOut - s.sold - s.waste, `shop ${i}`).toBe(s.closing);
    }
    // Shop 3 never had a product, so its zeros are known; it has no sales though.
    expect(v.kilos.leftOut).toEqual([2]);
    const t = v.kilos.total;
    expect(t).not.toBeNull();
    expect((t?.opening ?? 0) + (t?.received ?? 0) + (t?.transferIn ?? 0) - (t?.transferOut ?? 0) - (t?.sold ?? 0) - (t?.waste ?? 0)).toBe(t?.closing);
    const lemon = byName(v.products, "Limón");
    expect(lemon.sum.closing).toBe(lemon.sum.opening + lemon.sum.received - lemon.sum.sold - lemon.sum.waste);
    expect(lemon.crateSize).toBe(10_000);
  });

  it("has no total when no shop adds up, and counts nothing sold yet today as 0", () => {
    const nothing = view({ sales: [], daily: [], payments: [], stock: [stock(1, A, { opening_grams: 100, closing_grams: 100 })], currency: { shops: [{ shop_id: 1, gap_before: null, gap_on_day: true }], since: [{ shop_id: 1, product_id: A, day: "2027-01-01" }] } });
    expect(nothing.kilos.total).toBeNull();
    const morning = buildDayClose("2027-02-01", normalizeShops([]), raw({ sales: [], daily: [], payments: [], stock: [stock(1, A, { opening_grams: 100, closing_grams: 100 })] }), { openDay: true });
    expect(morning.kilos.total).toMatchObject({ opening: 100, sold: 0, closing: 100 });
  });

  it("gives a shop with only a day total its money, and no tickets, margin, stock or verdict", () => {
    const rows = raw({
      stock: [...raw().stock, stock(3, A, { opening_grams: 500, closing_grams: 500 })],
      currency: { ...raw().currency, shops: raw().currency.shops.map((s) => (s.shop_id === 3 ? { ...s, gap_on_day: true } : s)) },
      day_totals: [{ shop_id: 3, cash: 2.5, card: 3, bizum: 0.5 }],
    });
    const v = view(rows);
    expect(v.shops[2]).toMatchObject({ state: "total", salesKnown: false, verdict: "unchecked" });
    expect(v.summary.shops[2]).toMatchObject({ revenueCents: 600, cashCents: 250, cardCents: 300, bizumCents: 50, tickets: 0 });
    expect(v.summary.total).toMatchObject({ revenueCents: 1_000, tickets: 3, marginCents: 100 });
    // Money from a typed total has no tickets behind it: that is not a mismatch.
    expect(v.checks.moneyGaps).toEqual([]);
    expect(v.kilos.leftOut).toEqual([2]);
    expect(v.kilos.shops[2]).toMatchObject({ sold: null, closing: null });
    expect(v.review[0]).toMatchObject({ kind: "no_detail", title: "Shop 3: faltan las ventas por producto" });
    expect(v.review[0].reason).toContain("La balanza solo ha dado el total");
  });

  it("lists what needs a look, worst first, each with its reason", () => {
    const v = view({
      stock: [
        stock(1, A, { opening_grams: 2_115, sold_grams: 1_500, waste_grams: 0, closing_grams: 615 }),
        stock(2, A, { opening_grams: 2_115, sold_grams: 3_465, closing_grams: -1_350 }),
        stock(1, B, { opening_grams: 4_000, waste_grams: 2_360, sold_grams: 250, closing_grams: 1_390 }),
      ],
      sales: [sale(1, A, 1_500, 3, 1), sale(2, A, 3_465, 7, 2), sale(1, B, 250, 1, 0)],
      spoilage: [{ shop_id: 1, product_id: B, product_name: "=Melón", grams: 2_360 }],
      price_mismatches: [{ shop_id: 1, product_id: A, product_name: "Limón", sold_price_per_kg: 2, list_price_per_kg: 2.4, lines: 4 }],
      price_differences: [{ shop_id: 1, product_id: A, sold_price_per_kg: 2, list_price_per_kg: 2.4, difference: -0.6 }],
      unpublished: [{ shop_id: 2, product_id: A, crates: 3 }],
      received_records: [],
      transfer_records: [],
    });
    // A shop that opened the day below zero is not said to have "had" a negative amount.
    const below = view({ stock: [stock(2, A, { opening_grams: -500, sold_grams: 100, closing_grams: -600 })], sales: [sale(2, A, 100, 1, 0)] });
    expect(below.review.find((r) => r.kind === "negative")?.reason).toBe("Ya empezó el día en negativo y se vendieron 0,100. Puede faltar una entrada.");
    expect(v.review.filter((r) => r.kind !== "money").map((r) => [r.kind, r.title])).toEqual([
      ["no_detail", "Shop 3: faltan las ventas por producto"],
      ["negative", "Limón, Shop 2"],
      ["high_waste", "=Melón, Delicias"],
      ["off_list", "Limón, Delicias"],
    ]);
    const [, negative, waste, offList] = v.review.filter((r) => r.kind !== "money");
    expect(negative.reason).toBe("Había 2,115 y se vendieron 3,465. Hay 3 cajas descargadas sin publicar.");
    expect(negative.amount).toEqual({ unit: "g", amount: -1_350 });
    expect(waste.reason).toBe("Merma: el 59 % de lo que había.");
    expect(offList.reason).toBe(`4 ventas a ${formatEur(2)}/kg. En la lista, a ${formatEur(2.4)}/kg.`);
    expect(offList.amount).toEqual({ cents: -60 });
  });
});

describe("?dia=", () => {
  const today = "2027-03-28";

  it("opens on yesterday before 06:00 Madrid", () => {
    expect(defaultCloseDay(new Date("2027-03-28T05:59:00+02:00"))).toBe("2027-03-27");
    expect(defaultCloseDay(new Date("2027-03-28T06:00:00+02:00"))).toBe("2027-03-28");
    expect(defaultCloseDay(new Date("2027-10-31T00:30:00+02:00"))).toBe("2027-10-30");
    expect(parseDayParam(undefined, today, "2027-03-27")).toEqual({ day: "2027-03-27", problem: null });
    expect(parseDayParam(today, today, "2027-03-27")).toEqual({ day: today, problem: null });
    expect(parseDayParam("x", today, "2027-03-27")).toEqual({ day: "2027-03-27", problem: expect.stringContaining("se muestra ayer") });
  });

  it("accepts a past or present day and otherwise shows today, saying why", () => {
    expect(parseDayParam(undefined, today)).toEqual({ day: today, problem: null });
    expect(parseDayParam("2027-03-27", today)).toEqual({ day: "2027-03-27", problem: null });
    for (const bad of ["2027-02-30", "ayer", ["2027-01-01", "2027-01-02"]]) {
      expect(parseDayParam(bad, today)).toEqual({ day: today, problem: expect.stringContaining("no es válida") });
    }
    expect(parseDayParam("2027-03-29", today)).toEqual({ day: today, problem: expect.stringContaining("todavía no ha llegado") });
  });

  it("names the weekday and date on both sides of a clock change", () => {
    expect(longDay("2027-03-28")).toBe("domingo 28/03/2027");
    expect(longDay("2027-10-31")).toBe("domingo 31/10/2027");
  });
});
