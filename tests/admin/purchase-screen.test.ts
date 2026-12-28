import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ClosedPurchase } from "@/components/admin/purchase/ClosedPurchase";
import { PrintSheet } from "@/components/admin/purchase/PrintSheet";
import { PurchaseWorkspace } from "@/components/admin/purchase/PurchaseWorkspace";
import { closureReason, eventLabel } from "@/lib/calendar-names";
import type { ForecastInputRow } from "@/lib/forecast/advisor";
import type { PurchaseInputs } from "@/lib/purchase/build";
import { buyingAfter, defaultPurchaseDay, parsePurchaseDay } from "@/lib/purchase/day";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { countOf, purchaseGroups } from "@/lib/purchase/view";
import { asUsual, basisSentence, countedCaption, countedSentence, hasNoSales, orderSentence, orderSum, productTerms, purchaseTitle, purchaseWarnings, roughly, statusSentence, stockHead, stockText } from "@/lib/purchase/words";
import { APPLE, CHRISTMAS, DAY, forecastRow, GRAPE, historyDays, OPENING, POTATO, purchaseView, SHOPS } from "../support/purchase-view";

/** What /admin/compra says and shows: the order as a sum, the days that count, one reason per row. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));

const apple = (over: Partial<ForecastInputRow> = {}) => forecastRow({ product_id: APPLE, product_name: "Manzana Fuji", ...over });
const potato = (over: Partial<ForecastInputRow> = {}) => forecastRow({ product_id: POTATO, product_name: "Patata", category_bracket: "Hortaliza", ...over });
const withRows = (rows: ForecastInputRow[], over: Partial<PurchaseInputs> = {}) => purchaseView({ forecast: { rows, events: over.calendar ?? CHRISTMAS }, ...over });
const reasons = (view: PurchaseView) => view.rows.map((r) => r.reason);
const spaces = (text: string) => text.replaceAll("\u00a0", " ");

const amount = (text: string) => Number(text.replaceAll(".", ""));
function addsUp(rows: readonly PurchaseRow[]): void {
  const { terms, result } = orderSum(rows, DAY);
  expect(terms.reduce((acc, t) => acc + (t.sign === "−" ? -1 : 1) * amount(t.value), 0)).toBe(amount(result.value));
  expect(amount(result.value)).toBe(rows.reduce((acc, r) => acc + r.crates, 0));
}

describe("names of the calendar", () => {
  it("drops the place and says the product first", () => {
    expect([eventLabel("San Valero (Zaragoza)"), eventLabel("Nochevieja – uvas"), eventLabel("Reyes")]).toEqual(["San Valero", "Uvas de Nochevieja", "Reyes"]);
    expect(closureReason("Cierre semanal")).toBe("descanso semanal");
  });
});

describe("the day bought for", () => {
  it("is today until the shops open and tomorrow from then on", () => {
    expect(defaultPurchaseDay(new Date("2026-12-28T05:10:00+01:00"))).toBe("2026-12-28");
    expect(defaultPurchaseDay(new Date("2026-12-28T08:59:00+01:00"))).toBe("2026-12-28");
    expect(defaultPurchaseDay(new Date("2026-12-28T09:00:00+01:00"))).toBe("2026-12-29");
    expect(parsePurchaseDay("2026-12-01", "2026-12-28", "2026-12-28")).toEqual({ day: "2026-12-28", problem: "Solo se puede calcular de hoy a unos días vista: se muestra hoy." });
  });

  it("follows the day that was closed, with the plain address for the default day", () => {
    const evening = new Date("2026-12-28T20:58:00+01:00");
    expect(buyingAfter("2026-12-28", evening)).toEqual({ href: "/admin/compra", label: "Ver la compra de mañana" });
    // Before 06:00 the close shows yesterday: the list is today's.
    expect(buyingAfter("2026-12-27", new Date("2026-12-28T05:10:00+01:00"))).toEqual({ href: "/admin/compra", label: "Ver la compra de hoy" });
    expect(buyingAfter("2026-12-27", evening)).toEqual({ href: "/admin/compra?dia=2026-12-28", label: "Ver la compra de hoy" });
    expect(buyingAfter("2026-12-10", evening)).toEqual({ href: "/admin/compra", label: "Ver la compra de mañana" });
  });

  it("is said in words", () => {
    expect([purchaseTitle("2026-12-28", "2026-12-28"), purchaseTitle("2026-12-29", "2026-12-28"), purchaseTitle("2027-01-02", "2026-12-28")]).toEqual(["Compra para hoy", "Compra para mañana", "Compra para el sábado 2"]);
    expect(basisSentence(purchaseView())).toBe("Calculado el lunes a las 20:58 con las ventas de los últimos 7 días.");
  });

  it("tells whether the figure can still move", () => {
    expect(statusSentence(purchaseView())).toBe("Cuenta con lo que falta por vender hoy. La cifra definitiva, a partir de las 21:30.");
    expect(statusSentence(purchaseView({ now: new Date("2026-12-28T21:40:00+01:00") }))).toBe("Hoy ya ha terminado: la cifra es definitiva.");
    expect(statusSentence(purchaseView({ day: "2027-01-02", now: new Date("2027-01-01T18:00:00+01:00") }))).toBe("Hoy está cerrado: la cifra es definitiva.");
    expect(statusSentence(purchaseView({ day: "2026-12-29", now: new Date("2026-12-29T05:10:00+01:00") }))).toContain("mensaje de las 04:30");
  });
});

describe("the days that count", () => {
  it("are five from the day bought for, each with what it changes", () => {
    const days = purchaseView().countedDays;
    expect(days.map((d) => d.date)).toEqual(["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(days[2].events).toEqual([{ name: "Nochevieja", effects: ["fruta +30\u00a0%", "uvas ×3,5"] }]);
    expect(days[3]).toMatchObject({ closed: "Año Nuevo", events: [], weekdayEffect: null });
    // Tuesdays and Saturdays have a factor of their own.
    expect(days.map((d) => d.weekdayEffect)).toEqual(["−15\u00a0%", null, null, null, "+30\u00a0%"]);
    expect(countedSentence(purchaseView())).toBe("Nochevieja el jueves 31; cerrado el viernes 1 (Año Nuevo).");
  });

  it("say what of them is already in the order: its own weekday and the fiesta ahead, never another day's weekday", () => {
    const spoken = (view: PurchaseView) => spaces(countedCaption(view));
    // Saturday's +30 % is on the strip and in no product's sum.
    const tuesday = purchaseView();
    expect(spoken(tuesday)).toBe("Ya cuentan el −15 % del martes y Nochevieja.");
    expect(productTerms(tuesday.rows[0], tuesday).filter((t) => t.sign === "×").map((t) => t.label)).toEqual(["Martes", "Uvas de Nochevieja", "Un 10 % más"]);
    expect(spoken(purchaseView({ day: "2026-12-30" }))).toBe("Ya cuenta Nochevieja.");
    expect(spoken(purchaseView({ day: "2027-01-02", calendar: [] }))).toBe("Ya cuenta el +30 % del sábado.");
    expect(spoken(purchaseView({ day: "2026-12-30", calendar: [] }))).toBe("Ninguna fiesta cambia esta compra.");
    const two = CHRISTMAS.map((e) => (e.event_name === "Nochevieja – uvas" ? { ...e, event_name: "Feria", event_date: "2026-12-30" } : e));
    expect(spoken(purchaseView({ calendar: two }))).toBe("Ya cuentan el −15 % del martes y la fiesta más fuerte.");
  });

  it("show both effects on a fiesta that is bought for, as its sums multiply by both", () => {
    // Tuesday 5 January.
    const eve = purchaseView({ day: "2027-01-05", now: new Date("2027-01-04T20:58:00+01:00"), calendar: [{ ...CHRISTMAS[1], event_date: "2027-01-05", event_name: "Víspera de Reyes" }] });
    expect(eve.countedDays[0]).toMatchObject({ events: [{ name: "Víspera de Reyes" }], weekdayEffect: "−15\u00a0%" });
    expect(spaces(countedCaption(eve))).toBe("Ya cuentan el −15 % del martes y Víspera de Reyes.");
  });

  it("reach four days past the next open one from a closed day, and name the shop that takes a day off", () => {
    const closed = purchaseView({ day: "2027-01-01", now: new Date("2026-12-31T21:00:00+01:00") });
    expect(closed).toMatchObject({ closed: "Año Nuevo", nextOpenDay: "2027-01-02" });
    expect(closed.countedDays.at(-1)?.date).toBe("2027-01-06");
    const shopOff = purchaseView({ closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: s.id === 2 ? [3] : [] })) });
    expect(shopOff.countedDays.map((d) => d.closedShops)).toEqual([[], ["Tienda 2"], [], [], []]);
  });
});

describe("the order as a sum", () => {
  it("is true whatever the changes, with the products that have no usual order as a term of their own", () => {
    const cases = [
      withRows([forecastRow()]),
      withRows([forecastRow(), apple({ configured_baseline_crates: null }), potato({ current_stock_grams: 200_000 })]),
      withRows([apple({ current_stock_grams: 900_000 }), potato({ configured_baseline_crates: null, historical_baseline_crates: null })]),
      withRows([]),
    ];
    for (const view of cases) addsUp(view.rows);
    const { terms, result } = orderSum(cases[1].rows, DAY);
    expect(terms.map((t) => `${t.sign}${t.label}`)).toEqual(["Un martes normal", "+De más", "+Sin pedido habitual"]);
    expect(result.label).toBe("Comprar para un día");
    // Fewer crates than usual is a subtraction, not a negative figure.
    expect(orderSum(cases[2].rows, DAY).terms[1]).toMatchObject({ sign: "−", label: "De menos" });
  });

  it("reads the same on paper", () => {
    const view = withRows([forecastRow(), apple({ configured_baseline_crates: null })]);
    const { total, parts } = orderSentence(view.rows, DAY);
    const [usual, more, without] = orderSum(view.rows, DAY).terms.map((t) => t.value);
    expect(total).toBe(`${orderSum(view.rows, DAY).result.value} cajas`);
    expect(parts).toBe(`${usual} de un martes normal, ${more} de más y ${without} sin pedido habitual`);
  });

  it("asks for the usual orders when nothing was sold", () => {
    const view = withRows([forecastRow({ grams_sold_7d: 0 }), apple({ grams_sold_7d: 0, configured_baseline_crates: 2 })]);
    expect(hasNoSales(view)).toBe(true);
    const rows = asUsual(view.rows);
    expect(rows.map((r) => [r.name, r.crates, r.deltaCrates])).toEqual([
      ["Manzana Fuji", 2, 0],
      ["Uva Blanca", 3, 0],
    ]);
    addsUp(rows);
  });
});

describe("one reason per row", () => {
  const plain = { calendar: [], day: "2026-12-30" };

  it("says a category's fiesta once, and a product's own on its row", () => {
    const view = withRows([forecastRow(), apple({ configured_baseline_crates: 2 })]);
    expect(view.categoryFiestas.map((f) => ({ ...f, effect: spaces(f.effect) }))).toEqual([{ category: "Fruta", name: "Nochevieja", date: "2026-12-31", effect: "+30 %" }]);
    expect(view.rows.find((r) => r.id === GRAPE)?.reason).toBe("Uvas de Nochevieja el jueves");
    // Nothing of its own to say: the category row gives the reason.
    expect(view.rows.find((r) => r.id === APPLE)?.reason).toBe("");
  });

  it("gives the first that applies", () => {
    // 10 kg a day, a tenth more: 11 kg, 3 crates of 5 kg.
    expect(reasons(withRows([forecastRow({ grams_sold_7d: 0 })], plain))).toEqual(["Sin ventas en 7 días"]);
    expect(reasons(withRows([forecastRow({ current_stock_grams: 40_000 })], plain))).toEqual(["Hay de sobra"]);
    expect(reasons(withRows([forecastRow({ current_stock_grams: 6_000 })], plain))).toEqual(["Queda mucho"]);
    expect(reasons(withRows([forecastRow({ configured_baseline_crates: 1 })], plain))).toEqual(["Se está vendiendo más"]);
    expect(reasons(withRows([forecastRow({ configured_baseline_crates: 5 })], plain))).toEqual(["Se está vendiendo menos"]);
    expect(reasons(withRows([forecastRow({ configured_baseline_crates: null })], plain))).toEqual(["Sin pedido habitual"]);
    expect(reasons(withRows([forecastRow()], plain))).toEqual(["–"]);
    expect(reasons(withRows([forecastRow({ configured_baseline_crates: 4 })], { calendar: [] }))).toEqual(["Martes: se vende menos"]);
  });

  it("claims nothing about stock nobody knows", () => {
    const gap = { shops: [{ shop_id: 3, gap_before: "2026-12-29", gap_on_day: true }], since: [{ shop_id: 3, product_id: GRAPE, day: "2026-12-01" }] };
    const [row] = withRows([forecastRow({ current_stock_grams: 40_000 })], { ...plain, currency: gap }).rows;
    expect(row).toMatchObject({ reason: "Se está vendiendo menos", stockShown: "unknown" });
    expect(stockText(row)).toBe("s/d");
  });
});

describe("what makes a figure doubtful", () => {
  const history = (over: Partial<PurchaseInputs["history"]>) => ({ history: { current: [], opening: OPENING, days: historyDays(DAY), unpublished: [], ...over } });

  it("says the most useful doubt on the row and all of them in the product's sum", () => {
    const unpublished = [{ shop_id: 1, product_id: GRAPE, crates: 3 }];
    const negative = [{ shop_id: 3, product_id: GRAPE, grams: -440 }];
    const [row] = purchaseView(history({ unpublished, current: negative })).rows;
    expect(row.doubt).toBe("3 cajas sin publicar");
    expect(row.warnings).toEqual(["3 cajas sin publicar: no cuentan como stock", "Stock negativo en Tienda 3: cuenta como 0"]);
    expect(purchaseView(history({ current: negative })).rows[0].doubt).toBe("En negativo en la Tienda 3");
    expect(purchaseView().rows[0].doubt).toBeNull();
  });

  it("names a shop that gives only its daily total once, not on every row", () => {
    const products = [GRAPE, APPLE, POTATO];
    const view = withRows([forecastRow(), apple(), potato()], {
      history: { current: products.map((product_id) => ({ shop_id: 1, product_id, grams: 5_000 })), opening: OPENING, days: historyDays(DAY, [1, 2]), unpublished: [] },
      currency: { shops: [{ shop_id: 3, gap_before: "2026-12-27", gap_on_day: true }], since: [1, 3].flatMap((shop_id) => products.map((product_id) => ({ shop_id, product_id, day: "2026-12-01" }))) },
    });
    expect(view.stockUnknownIn).toEqual(["Tienda 3"]);
    expect(view.rows.map((r) => r.doubt)).toEqual([null, null, null]);
    expect(stockHead(view)).toBe("En 2 de 3 tiendas, cajas");
    expect(view.rows.map(stockText)).toEqual(["1,0", "1,0", "1,0"]);
    expect(purchaseWarnings(view).map((w) => w.text)).toEqual([
      "Faltan las ventas por producto de la Tienda 3 en 5 de 5 días, y tampoco se sabe su stock: cuentan como días sin vender y las cifras salen bajas.",
    ]);
  });

  it("warns before a holiday, days ahead and without the weekly closing days", () => {
    const eve = purchaseView({ day: "2026-12-31", now: new Date("2026-12-30T21:40:00+01:00") });
    expect(purchaseWarnings(eve).map((w) => w.text)).toEqual([expect.stringMatching(/^El viernes 1 se cierra y esta compra es solo para el jueves 31: /)]);
    const ahead = purchaseView({ day: "2026-12-30", closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: null })) });
    expect(purchaseWarnings(ahead)).toEqual([
      { text: "Falta 1 día por vender antes del miércoles: las cifras salen bajas. Vuelve a mirarlo la víspera." },
      { text: expect.stringMatching(/^Di qué días cierra cada tienda/), link: { href: "/admin/ajustes#cierre-semanal", label: "Elegir los días" } },
    ]);
  });
});

describe("one product's sum", () => {
  it("goes from what was sold to the crates, with every factor that counts", () => {
    const view = withRows([forecastRow({ current_stock_grams: 2_610 })]);
    const lines = productTerms(view.rows[0], view).map((t) => `${t.sign} ${t.label}${t.note ? ` (${t.note})` : ""}: ${t.value}`.trim());
    expect(lines).toEqual([
      "Vendido en 7 días (6 días abiertos: el 25 fue Navidad): 60,000 kg",
      "÷ 6 días: 10,000 kg",
      "× Martes: 0,85",
      "× Uvas de Nochevieja (el jueves): 3,50",
      "= Se espera vender: unos 30 kg",
      "× Un 10 % más (para que no falte): unos 33 kg",
      "− Queda en las 3 tiendas: 2,610 kg",
      "= Falta: unos 30 kg",
      "÷ 5 kg por caja (se redondea hacia arriba): 7 cajas",
    ]);
  });

  describe("while today is still selling", () => {
    // Monday, one shop: 60 kg in 6 days × 0.85 × 3.5 (grapes, three days before New Year's Eve) = 29.75 kg expected.
    const day = (date: string, sold_grams: number, shop_id = 1) => ({ shop_id, product_id: GRAPE, day: date, net_grams: -sold_grams, sold_grams });
    const week = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-27"].map((d) => day(d, 10_000));
    const read = (grams: number, over: Partial<PurchaseInputs> = {}) =>
      withRows([forecastRow({ current_stock_grams: 40_000 })], {
        history: { current: [{ shop_id: 1, product_id: GRAPE, grams: 40_000 }], opening: OPENING, days: [...week, day("2026-12-28", grams)], unpublished: [] },
        ...over,
      });

    it("does not subtract what will be gone tonight, and says how much that is", () => {
      const view = read(9_750);
      expect(view.rows[0]).toMatchObject({ stock: 40_000, stillToSell: 20_000, needed: 12_725, crates: 3 });
      expect(productTerms(view.rows[0], view).slice(-5).map((t) => `${t.sign} ${t.label}${t.note ? ` (${t.note})` : ""}: ${t.value}`)).toEqual([
        "× Un 10 % más (para que no falte): unos 33 kg",
        "− Queda en las 3 tiendas: 40,000 kg",
        "+ Se venderá hoy todavía (lo que se espera menos lo ya vendido): unos 20 kg",
        "= Falta: unos 13 kg",
        "÷ 5 kg por caja (se redondea hacia arriba): 3 cajas",
      ]);
    });

    it("is the 04:30 figure once the shops are closed, or once more was sold than expected", () => {
      for (const view of [read(9_750, { now: new Date("2026-12-28T21:30:00+01:00") }), read(31_000)]) {
        expect(view.rows[0]).toMatchObject({ stock: 40_000, stillToSell: 0, crates: 0 });
        expect(productTerms(view.rows[0], view).some((t) => t.label.startsWith("Se venderá hoy"))).toBe(false);
      }
    });

    it("counts only the shops that open that day when one rests, and says so", () => {
      const rests = SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: s.id === 2 ? [2] : [] }));
      const both = { current: [1, 2].map((shop_id) => ({ shop_id, product_id: GRAPE, grams: 40_000 })), opening: OPENING, days: [...week, ...week.map((d) => ({ ...d, shop_id: 2 })), day("2026-12-28", 9_750)], unpublished: [] };
      const view = read(9_750, { closingDays: rests, history: both });
      // Shop 2 has its 29.75 kg to sell today and rests on Tuesday: only the 20 of shop 1 come off the 40 that count.
      expect(view.rows[0]).toMatchObject({ stock: 40_000, stillToSell: 20_000, crates: 3 });
      expect(productTerms(view.rows[0], view).slice(-4, -2).map((t) => `${t.sign} ${t.label}${t.note ? ` (${t.note})` : ""}: ${t.value}`)).toEqual([
        "− Queda en las tiendas que abren: 40,000 kg",
        "+ Se venderá hoy todavía (en esas tiendas, lo que se espera menos lo ya vendido): unos 20 kg",
      ]);
    });

    it("says whose sales it does not know", () => {
      const view = read(9_750, { currency: { shops: [{ shop_id: 3, gap_before: "2026-12-27", gap_on_day: true }], since: [{ shop_id: 3, product_id: GRAPE, day: "2026-12-01" }] } });
      expect(productTerms(view.rows[0], view).find((t) => t.sign === "+")?.note).toBe("sin contar la Tienda 3: no se sabe lo que vende");
    });
  });

  it("says an estimate as one", () => {
    expect([roughly(33_266), roughly(4_260), roughly(20)]).toEqual(["unos 33 kg", "unos 4,3 kg", "casi nada"]);
  });
});

describe("the lists", () => {
  const view = withRows([apple({ current_stock_grams: 900_000 }), potato(), forecastRow(), forecastRow({ product_id: "00000000-0000-4000-8000-0000000000a4", product_name: "Chayote", configured_baseline_crates: null, current_stock_grams: 900_000 })]);

  it("count what is to buy, what changes and all, and show as many rows as they count", () => {
    // The apples are usual and not needed: they change, and are not on the list.
    expect([countOf(view.rows, "order"), countOf(view.rows, "changes"), countOf(view.rows, "all")]).toEqual([2, 3, 4]);
    for (const list of ["order", "changes", "all"] as const) expect(purchaseGroups(view.rows, { list, query: "" }).flatMap((g) => g.rows)).toHaveLength(countOf(view.rows, list));
    expect(purchaseGroups(view.rows, { list: "order", query: "" }).flatMap((g) => g.rows.map((r) => r.crates))).not.toContain(0);
  });

  it("go by category, the biggest change first, and a search looks through all of them", () => {
    expect(purchaseGroups(view.rows, { list: "changes", query: "" }).map((g) => [g.category, ...g.rows.map((r) => r.name)])).toEqual([
      ["Fruta", "Uva Blanca", "Manzana Fuji"],
      ["Hortaliza", "Patata"],
    ]);
    expect(purchaseGroups(view.rows, { list: "changes", query: "chay" }).flatMap((g) => g.rows.map((r) => r.name))).toEqual(["Chayote"]);
  });
});

describe("the screens", () => {
  const html = (view: PurchaseView) => renderToStaticMarkup(createElement(PurchaseWorkspace, { view, problem: null, demo: true }));
  /** What is read: the text and the labels, without the markup. */
  const text = (page: string) => [...page.matchAll(/ (?:aria-label|title)="([^"]*)"/g)].map((m) => m[1]).join("\n") + page.replace(/<style>.*?<\/style>|<[^>]+>/g, "\n");

  it("never prints an internal word, a middle dot or an empty figure", () => {
    const page = text(html(withRows([forecastRow(), apple(), potato({ configured_baseline_crates: null })])));
    for (const word of ["baseline", "null", "NaN", "undefined", " · ", "Shop"]) expect(page).not.toContain(word);
  });

  it("asks for the usual order without sales, and says so when there is nothing to work from", () => {
    expect(html(withRows([forecastRow({ grams_sold_7d: 0 })]))).toContain("Todavía no hay ventas suficientes. Pide lo de siempre.");
    expect(html(withRows([]))).toContain("Todavía no hay ventas ni pedidos habituales con los que calcular la compra.");
  });

  it("counts what is bought on a phone, and says it once when there is nothing to buy", () => {
    const some = html(withRows([forecastRow()]));
    expect(some).toContain('role="progressbar"');
    const nothing = html(withRows([forecastRow({ current_stock_grams: 900_000 })]));
    expect(nothing).not.toContain('role="progressbar"');
    expect(text(nothing)).toContain("Ese día no hace falta comprar nada.");
    expect(text(nothing)).not.toContain("de 0 cajas");
  });

  it("offers the next open day from a closed one, and nothing to print", () => {
    const view = purchaseView({ day: "2027-01-01", now: new Date("2026-12-31T21:00:00+01:00") });
    const page = renderToStaticMarkup(createElement(ClosedPurchase, { view, problem: null }));
    expect(page).toContain("Mañana no hay compra: las tiendas cierran por Año Nuevo.");
    expect(page).toContain("La próxima es la del sábado 2 de enero.");
    expect(page).toContain("Ver la compra del sábado 2");
    expect(page).not.toContain("Imprimir");
  });

  it("prints the list with the sum, the changes and what is not needed this time", () => {
    const view = withRows([forecastRow(), apple({ current_stock_grams: 900_000 })]);
    const page = renderToStaticMarkup(createElement(PrintSheet, { view, rows: view.rows, demo: true }));
    expect(page).toContain("Compra, martes 29 de diciembre de 2026");
    expect(page).toContain("Esta vez no, aunque sueles pedirlos:</strong> Manzana Fuji.");
    expect(page).toContain("Demo: datos inventados.");
  });
});
