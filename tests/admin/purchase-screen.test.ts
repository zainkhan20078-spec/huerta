import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ClosedPurchase } from "@/components/admin/purchase/ClosedPurchase";
import { PrintSheet } from "@/components/admin/purchase/PrintSheet";
import { PurchaseWorkspace } from "@/components/admin/purchase/PurchaseWorkspace";
import { closureReason, eventLabel } from "@/lib/calendar-names";
import { buyingAfter, defaultPurchaseDay, parsePurchaseDay } from "@/lib/purchase/day";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { countOf, purchaseGroups } from "@/lib/purchase/view";
import { basisSentence, countedCaption, countedSentence, coverSentences, orderSentence, orderSum, productTerms, purchaseTitle, purchaseWarnings, statusSentence, stockHead, stockText } from "@/lib/purchase/words";
import { APPLE, averagedDays, CHRISTMAS, DAY, forecastRow, GRAPE, inputs, plenty, POTATO, purchaseView, sale, SHOPS, tickets, type TestInputs, type TestProduct } from "../support/purchase-view";

/** What /admin/compra says and shows: the order as a sum, the days that count, one reason per row. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));

const apple = (over: Partial<TestProduct> = {}) => forecastRow({ product_id: APPLE, product_name: "Manzana Fuji", ...over });
const potato = (over: Partial<TestProduct> = {}) => forecastRow({ product_id: POTATO, product_name: "Patata", category_bracket: "Hortaliza", ...over });
const withRows = (products: TestProduct[], over: TestInputs = {}) => purchaseView({ products, ...over });
/** No till has written anything down: every shop sells on its scale. */
const NO_TILLS: TestInputs = { tillsOff: [1, 2, 3], history: { current: [], opening: [], days: [], unpublished: [] } };
/** "− Stock (note): 3 kg": every line of a product's sum. */
const linesOf = (view: PurchaseView, row = view.rows[0]) => productTerms(row, view).map((t) => `${t.sign} ${t.label}${t.note ? ` (${t.note})` : ""}: ${t.value}`.trim());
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
    expect(basisSentence(purchaseView())).toBe("Calculado el lunes a las 20:58 con las ventas de 7 días, hasta el domingo.");
    // Once closed, today is one of the 7.
    expect(basisSentence(purchaseView({ now: new Date("2026-12-28T21:30:00+01:00") }))).toContain("hasta el lunes.");
    expect(basisSentence(purchaseView(NO_TILLS))).toBe("Es tu pedido habitual de un martes.");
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
    expect(terms.map((t) => `${t.sign}${t.label}`)).toEqual(["Pedido habitual del martes", "+De más", "+Sin pedido habitual"]);
    expect(result.label).toBe("Comprar para un día");
    // Fewer crates than usual is a subtraction, not a negative figure.
    expect(orderSum(cases[2].rows, DAY).terms[1]).toMatchObject({ sign: "−", label: "De menos" });
  });

  it("reads the same on paper", () => {
    const view = withRows([forecastRow(), apple({ configured_baseline_crates: null })]);
    const { total, parts } = orderSentence(view.rows, DAY);
    const [usual, more, without] = orderSum(view.rows, DAY).terms.map((t) => t.value);
    expect(total).toBe(`${orderSum(view.rows, DAY).result.value} cajas`);
    expect(parts).toBe(`${usual} del pedido habitual del martes, ${more} de más y ${without} sin pedido habitual`);
  });

  it("is the usual order, and nothing else, when no shop has written its sales down", () => {
    const view = withRows([forecastRow(), apple({ configured_baseline_crates: 2 })], NO_TILLS);
    expect(view.rows.map((r) => [r.name, r.crates, r.deltaCrates, r.reason, stockText(r)])).toEqual([
      ["Manzana Fuji", 2, 0, "–", "–"],
      ["Uva Blanca", 3, 0, "–", "–"],
    ]);
    addsUp(view.rows);
    // Two days before New Year's Eve, and it does not count it.
    expect(statusSentence(view)).toBe("Faltan ventas por producto para calcular la compra: pide tu pedido habitual. Nochevieja en 2 días: tu pedido habitual no lo cuenta.");
    expect(countedCaption(view)).toBe("Tu pedido habitual no cuenta ninguna fiesta.");
    expect([view.categoryFiestas, purchaseWarnings(view)]).toEqual([[], []]);
    // Nor does it matter to it on which days a shop rests.
    expect(purchaseWarnings(purchaseView({ ...NO_TILLS, closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: null })) }))).toEqual([]);
    expect(linesOf(view)).toEqual(["Pedido habitual del martes (tal cual): 2 cajas"]);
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
    const reason = (over: Partial<TestProduct>, inputs: TestInputs = plain) => reasons(withRows([forecastRow({ grams_sold_7d: 70_000, ...over })], inputs));
    expect(reason({ grams_sold_7d: 0 })).toEqual(["Sin ventas en 7 días"]);
    expect(reason({ current_stock_grams: 40_000 })).toEqual(["Hay de sobra"]);
    expect(reason({ current_stock_grams: 6_000 })).toEqual(["Queda mucho"]);
    expect(reason({ configured_baseline_crates: 1 })).toEqual(["Se está vendiendo más"]);
    expect(reason({ configured_baseline_crates: 5 })).toEqual(["Se está vendiendo menos"]);
    expect(reason({ configured_baseline_crates: null })).toEqual(["Sin pedido habitual"]);
    expect(reason({})).toEqual(["–"]);
    expect(reason({ configured_baseline_crates: 4 }, { calendar: [] })).toEqual(["Martes: se vende menos"]);
  });

  it("claims nothing about stock nobody knows", () => {
    const days = averagedDays(DAY, undefined, []);
    const view = withRows([forecastRow({ configured_baseline_crates: 5 })], {
      ...plain,
      currency: { shops: [{ shop_id: 3, gap_before: "2026-12-27", gap_on_day: false }], since: [{ shop_id: 3, product_id: GRAPE, day: "2026-12-01" }] },
      history: { current: [{ shop_id: 3, product_id: GRAPE, grams: 40_000 }], opening: plenty(GRAPE), days: [...tickets(days), ...days.map((d) => sale(3, GRAPE, d, 10_000))], unpublished: [] },
    });
    // The 40 kg that would have been "de sobra" are not taken off, nor given as the reason.
    expect(view.rows[0]).toMatchObject({ reason: "Se está vendiendo menos", stockShown: "unknown", stock: 0, crates: 3 });
    expect(stockText(view.rows[0])).toBe("s/d");
    expect(linesOf(view)).toContain("− Queda en las tiendas 1 y 2 (lo de la Tienda 3 no se sabe: no se resta): 0,000 kg");
  });
});

describe("what makes a figure doubtful", () => {
  const history = (over: Partial<NonNullable<TestInputs["history"]>>) => ({ history: { current: [], opening: plenty(GRAPE), days: [...tickets(averagedDays()), ...averagedDays().map((d) => sale(1, GRAPE, d, 10_000))], unpublished: [], ...over } });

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
    const view = withRows([forecastRow(), apple(), potato({ configured_baseline_crates: null })], {
      tillsOff: [3],
      history: {
        current: products.map((product_id) => ({ shop_id: 1, product_id, grams: 5_000 })),
        opening: plenty(...products),
        // Monday has sold all it was going to.
        days: [...tickets(averagedDays(), [1, 2]), ...products.flatMap((p) => [...averagedDays().map((d) => sale(1, p, d, 10_000)), sale(1, p, "2026-12-28", 90_000)])],
        unpublished: [],
      },
      currency: { shops: [{ shop_id: 3, gap_before: "2026-12-27", gap_on_day: true }], since: [1, 3].flatMap((shop_id) => products.map((product_id) => ({ shop_id, product_id, day: "2026-12-01" }))) },
    });
    expect(view.stockUnknownIn).toEqual(["Tienda 3"]);
    // Its part of the usual order is not known to be received by anyone: one of three. A product without one is short.
    expect(view.rows.map((r) => [r.name, r.usualPart, r.doubt])).toEqual([["Manzana Fuji", 5_000, null], ["Patata", 0, "Sin contar la Tienda 3"], ["Uva Blanca", 5_000, "Uvas de Nochevieja el jueves: el pedido habitual no la cuenta"]]);
    expect(stockHead(view)).toBe("En 2 de 3 tiendas, cajas");
    expect(view.rows.map(stockText)).toEqual(["1,0", "1,0", "1,0"]);
    expect(purchaseWarnings(view).map((w) => w.text)).toEqual([
      "Faltan ventas por producto de la Tienda 3: va con su parte de tu pedido habitual, y su stock no se resta.",
    ]);
    // 29.75 kg of grapes expected in the other two, a tenth more, 5 of them there; and a third of the 3 crates of a normal Tuesday.
    expect(linesOf(view, view.rows[2]).slice(-6)).toEqual([
      "× Un 10 % más (para que no falte): 32,725 kg",
      "− Queda en las tiendas 1 y 2: 5,000 kg",
      "= Falta en las tiendas 1 y 2: 27,725 kg",
      "+ Pedido habitual en la Tienda 3 (su parte del pedido habitual del martes): 5,000 kg",
      "= Falta: 32,725 kg",
      "÷ 5 kg por caja (se redondea hacia arriba): 7 cajas",
    ]);
    expect(linesOf(view)[0]).toBe("Vendido en 7 días (en las tiendas 1 y 2, hasta el domingo, 6 días abiertos: el 25 fue Navidad): 60,000 kg");
  });

  it("averages a shop with a missing day over the others, and says so", () => {
    const days = averagedDays();
    const view = purchaseView({
      currency: { shops: [{ shop_id: 1, gap_before: days[2], gap_on_day: false }], since: [{ shop_id: 1, product_id: GRAPE, day: "2026-12-01" }] },
      history: { current: [{ shop_id: 1, product_id: GRAPE, grams: 90_000 }], opening: plenty(GRAPE), days: [...tickets(days, [2, 3]), ...days.filter((_, i) => i !== 2).map((d) => sale(1, GRAPE, d, 10_000))], unpublished: [] },
    });
    // 50 kg in 5 days are 60 in the 6 of the others.
    expect(view.rows[0]).toMatchObject({ sold: 60_000, openDays: 6, average: 10_000, stock: 0 });
    expect(linesOf(view)[0]).toBe("Vendido en 7 días (hasta el domingo, ajustado a los días de cada tienda): 60,000 kg");
    expect(coverSentences(view)).toContain("Faltan ventas de la Tienda 1 en 1 de sus 6 días: su media sale de los otros.");
    expect(purchaseWarnings(view).map((w) => w.text)).toEqual(["No se sabe el stock de la Tienda 1: no se resta, así que puede sobrar."]);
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
    expect(linesOf(view)).toEqual([
      "Vendido en 7 días (hasta el domingo, 6 días abiertos: el 25 fue Navidad): 60,000 kg",
      "÷ 6 días: 10,000 kg",
      "× Martes: 0,85",
      "× Uvas de Nochevieja (el jueves): 3,50",
      "= Se espera vender: 29,750 kg",
      "× Un 10 % más (para que no falte): 32,725 kg",
      "− Queda en las 3 tiendas: 2,610 kg",
      "= Falta: 30,115 kg",
      "÷ 5 kg por caja (se redondea hacia arriba): 7 cajas",
    ]);
  });

  it("does not call a holiday closed on which a shop sold", () => {
    const view = purchaseView({ history: { current: [], opening: plenty(GRAPE), days: [...tickets([...averagedDays(), "2026-12-25"]), ...averagedDays().map((d) => sale(1, GRAPE, d, 10_000)), sale(1, GRAPE, "2026-12-25", 10_000)], unpublished: [] } });
    expect(linesOf(view).slice(0, 2)).toEqual(["Vendido en 7 días (hasta el domingo): 70,000 kg", "÷ 7 días: 10,000 kg"]);
  });

  describe("while today is still selling", () => {
    // Monday, one shop: 60 kg in 6 days × 0.85 × 3.5 (grapes, three days before New Year's Eve) = 29.75 kg expected.
    const week = averagedDays().map((d) => sale(1, GRAPE, d, 10_000));
    const others = tickets([...averagedDays(), "2026-12-28"]);
    const read = (grams: number, over: TestInputs = {}) =>
      withRows([forecastRow()], {
        history: { current: [{ shop_id: 1, product_id: GRAPE, grams: 40_000 }], opening: plenty(GRAPE), days: [...others, ...week, sale(1, GRAPE, "2026-12-28", grams)], unpublished: [] },
        ...over,
      });

    it("does not subtract what will be gone tonight, and says how much that is", () => {
      const view = read(9_750);
      expect(view.rows[0]).toMatchObject({ stock: 40_000, stillToSell: 20_000, needed: 12_725, crates: 3 });
      expect(linesOf(view).slice(-5)).toEqual([
        "× Un 10 % más (para que no falte): 32,725 kg",
        "− Queda en las 3 tiendas: 40,000 kg",
        "+ Se venderá hoy todavía (lo que se espera menos lo ya vendido): 20,000 kg",
        "= Falta: 12,725 kg",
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
      const both = { current: [1, 2].map((shop_id) => ({ shop_id, product_id: GRAPE, grams: 40_000 })), opening: plenty(GRAPE), days: [...others, ...week, ...week.map((d) => ({ ...d, shop_id: 2 })), sale(1, GRAPE, "2026-12-28", 9_750)], unpublished: [] };
      const view = read(9_750, { closingDays: rests, history: both });
      // Shop 2 has its 29.75 kg to sell today and rests on Tuesday: only the 20 of shop 1 come off the 40 that count.
      expect(view.rows[0]).toMatchObject({ stock: 40_000, stillToSell: 20_000, crates: 3 });
      expect(linesOf(view)[0]).toBe("Vendido en 7 días (en las tiendas 1 y 3, hasta el domingo, 6 días abiertos: el 25 fue Navidad): 60,000 kg");
      expect(linesOf(view).slice(-4, -2)).toEqual([
        "− Queda en las tiendas 1 y 3: 40,000 kg",
        "+ Se venderá hoy todavía (lo que se espera menos lo ya vendido): 20,000 kg",
      ]);
    });

    it("says whose stock it does not know, and expects nothing of it", () => {
      const view = read(9_750, { currency: { shops: [{ shop_id: 3, gap_before: "2026-12-27", gap_on_day: true }], since: [{ shop_id: 3, product_id: GRAPE, day: "2026-12-01" }] } });
      expect(linesOf(view)).toContain("− Queda en las tiendas 1 y 2 (lo de la Tienda 3 no se sabe: no se resta): 40,000 kg");
      const none = read(9_750, { currency: { shops: [1, 2, 3].map((shop_id) => ({ shop_id, gap_before: "2026-12-27", gap_on_day: true })), since: [1, 2, 3].map((shop_id) => ({ shop_id, product_id: GRAPE, day: "2026-12-01" })) } });
      expect(linesOf(none)).toContain("− Stock (no se sabe: no se resta): s/d");
      expect(none.rows[0]).toMatchObject({ stock: 0, stillToSell: 0, crates: 7 });
    });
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
    const usual = html(withRows([forecastRow()], NO_TILLS));
    expect(usual).toContain("Faltan ventas por producto para calcular la compra: pide tu pedido habitual.");
    expect(text(usual)).not.toMatch(/Ventas de los últimos|Se está vendiendo|no hace falta comprar/);
    expect(html(withRows([], NO_TILLS))).toContain("Faltan ventas por producto y no hay pedido habitual: no se puede calcular la compra.");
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

  it("says that a shop does not open that day, and that there is nothing to buy when none does", () => {
    const early = { day: DAY, now: new Date("2026-12-29T05:30:00+01:00") };
    // At that hour nobody has sold anything yet: with a ticket the mark would be refused.
    const { history } = inputs(early);
    const night = { ...early, history: { ...history, days: history.days.filter((d) => d.day !== DAY) } };
    const shut = (...ids: number[]) => purchaseView({ ...night, notOpened: ids.map((shop_id) => ({ shop_id, day: DAY })) });
    expect([shut(2).closedThatDay, shut(2).counted]).toEqual([["Tienda 2"], ["Tienda 1", "Tienda 3"]]);
    expect(coverSentences(shut(2))).toContain("La Tienda 2 no abre ese día: ni sus ventas ni su stock cuentan.");
    const page = renderToStaticMarkup(createElement(ClosedPurchase, { view: shut(1, 2, 3), problem: null }));
    expect(page).toContain("Hoy no hay compra: no abre ninguna tienda.");
  });

  it("prints the list with the sum, the changes and what is not needed this time", () => {
    const view = withRows([forecastRow(), apple({ current_stock_grams: 900_000 })]);
    const page = renderToStaticMarkup(createElement(PrintSheet, { view, rows: view.rows, demo: true }));
    expect(page).toContain("Compra, martes 29 de diciembre de 2026");
    expect(page).toContain("Del pedido habitual, esta vez no:</strong> Manzana Fuji.");
    expect(page).toContain("Demo: datos inventados.");
  });
});

it("the sum behind a figure can be worked out line by line from what is on the screen", () => {
  const view = purchaseView();
  const lines = linesOf(view);
  const grams = (start: string) => Math.round(Number(lines.find((l) => l.startsWith(start))!.split(": ").at(-1)!.replace(" kg", "").replace(/\./g, "").replace(",", ".")) * 1000);
  expect(lines.join("\n")).not.toContain("unos");
  expect(grams("= Falta:")).toBe(grams("× Un 10 % más") - grams("− Queda"));
});
