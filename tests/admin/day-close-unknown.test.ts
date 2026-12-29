import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DayCloseScreen } from "@/components/admin/day-close/DayCloseScreen";
import { buildDayClose, type DayCloseRaw } from "@/lib/day-close/build";
import { dayShopTable } from "@/lib/day-close/shop-table";
import type { DayCloseView } from "@/lib/day-close/types";
import { daySums, dayVerdict, smallPrint } from "@/lib/day-close/words";
import { normalizeShops } from "@/lib/shops";
import { A, B, raw, sale, stock } from "../support/day-close-view";

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/components/admin/day-close/actions", () => ({ markShopNotOpened: vi.fn(), restartShopStock: vi.fn() }));

/**
 * Review findings 3 and 4 on the day close: a shop whose till is off reads as unknown (today and
 * after midnight), a shop whose stock is unknown is named in the headline, and the owner is
 * offered what puts it right.
 */

const DAY = "2027-02-01";
const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const at = (time: string) => new Date(`${DAY}T${time}:00+01:00`);

/** Shops 1 and 2 sold; shop 3 recorded nothing. */
const rows: Partial<DayCloseRaw> = {
  sales: [sale(1, A, 1_000, 2, 0.66), sale(2, A, 500, 1, 0.33)],
  daily: [1, 2].map((shop_id) => ({ shop_id, tickets: 1, line_items: 1, revenue: shop_id === 1 ? 2 : 1, avg_basket: 1, gross_margin_eur: 0.4 })),
  payments: [
    { shop_id: 1, payment_method: "cash", tickets: 1, total: 2 },
    { shop_id: 2, payment_method: "card", tickets: 1, total: 1 },
  ],
  currency: {
    shops: [{ shop_id: 3, gap_before: null, gap_on_day: true }],
    since: [
      { shop_id: 1, product_id: A, day: "2027-01-01" },
      { shop_id: 2, product_id: A, day: "2027-01-01" },
      { shop_id: 3, product_id: B, day: "2027-01-01" },
    ],
  },
  stock: [
    stock(1, A, { opening_grams: 5_000, sold_grams: 1_000, closing_grams: 4_000 }),
    stock(2, A, { opening_grams: 900, sold_grams: 500, closing_grams: 400 }),
    stock(3, B, { opening_grams: 3_000, closing_grams: 3_000 }),
  ],
};

const build = (over: Partial<DayCloseRaw>, options: { openDay?: boolean; now?: Date } = {}) => buildDayClose(DAY, SHOPS, raw({ ...rows, ...over }), options);

const cells = (view: DayCloseView, label: string) =>
  dayShopTable(view)
    .flatMap((g) => g.rows)
    .find((r) => r.label.startsWith(label))?.cells;
const heads = (view: DayCloseView) => dayShopTable(view).map((g) => g.totalHead);

describe("a shop whose till is off", () => {
  const tillOff = { tillOff: [3] };

  it.each([
    ["today at 15:00", { openDay: true, now: at("15:00") }],
    ["after midnight", { openDay: false }],
  ])("reads as unknown, never as having sold nothing (%s)", (_when, options) => {
    const view = build(tillOff, options);
    expect(view.shops[2].state).toBe("missing");
    const text = dayVerdict(view, "15:00").text;
    // It sells on its scale: the headline says only what adds up, and claims nothing of it.
    expect(text).toContain("Los kilos cuadran al gramo en las tiendas 1 y 2, según lo registrado.");
    expect(dayVerdict(view, "15:00").tone).toBe("none");
    expect(text).not.toContain("vendido nada");
    for (const label of ["Ventas", "Tickets", "Margen", "Vendido", "Queda"]) expect(cells(view, label)?.[2], label).toBe("s/d");
    expect(heads(view)).toEqual(["1 y 2", "1 y 2"]);
    // Both sums are of shops 1 and 2: the first says so.
    expect(daySums(view).map((s) => s.terms[0].label)).toEqual(["Había en 1 y 2", "Efectivo"]);
  });

  it("is not the same as a shop with its till on that has not sold yet", () => {
    const view = build({}, { openDay: true, now: at("15:00") });
    expect(view.shops[2].state).toBe("not_yet");
    expect(dayVerdict(view, "15:00").text).toContain("La 3 todavía no ha vendido nada.");
    expect(cells(view, "Ventas")?.[2]).toBe("–");
  });

  it("knows its stock until 06:00, when its scale starts selling", () => {
    expect(cells(build(tillOff, { openDay: true, now: at("05:30") }), "Queda")?.[2]).toBe("s/d");
    expect(build(tillOff, { openDay: true, now: at("05:30") }).products.find((p) => p.id === B)?.stock[2]).toEqual({ opening: true, closing: true });
    expect(build(tillOff, { openDay: true, now: at("06:00") }).products.find((p) => p.id === B)?.stock[2]).toEqual({ opening: true, closing: false });
  });
});

describe("a till switched on halfway through today", () => {
  // Shop 3 sold on its scale this morning; its till is on now.
  const today = { partDays: [{ shop_id: 3, day: DAY }] };
  const view = () => build(today, { openDay: true, now: at("15:00") });

  it("is unknown until its first ticket, never nothing sold", () => {
    expect(view().shops[2].state).toBe("missing");
    expect(cells(view(), "Ventas")?.[2]).toBe("s/d");
    expect(dayVerdict(view(), "15:00").text).not.toContain("vendido nada");
  });

  it("leaves its stock unknown today, and offers to count it afresh", () => {
    expect(view().products.find((p) => p.id === B)?.stock[2]).toEqual({ opening: true, closing: false });
    expect(view().stockFixes).toEqual([{ shopIndex: 2, day: DAY, canMarkClosed: false }]);
    // Restarted, the stock is known; what the scale sold this morning still is not.
    const restarted = build({ ...today, currency: { shops: [{ shop_id: 3, gap_before: null, gap_on_day: false, restarted: true, restart_day: DAY }], since: [{ shop_id: 3, product_id: B, day: DAY }] } }, { openDay: true, now: at("16:00") });
    expect(restarted.products.find((p) => p.id === B)?.stock[2]?.closing).toBe(true);
    expect(restarted.stockFixes).toEqual([]);
    expect(restarted.shops[2].state).toBe("missing");
  });

  it("says why there are no sales to check", () => {
    expect(view().review.find((r) => r.kind === "no_detail")?.reason).toBe("La caja estuvo apagada parte del día: lo vendido entonces no está apuntado. Sin ello no se sabe qué queda.");
  });

  it("says that sales are missing from a shop that has some", () => {
    const view = build({ partDays: [{ shop_id: 2, day: DAY }] }, { openDay: true, now: at("15:00") });
    expect(smallPrint(view)).toContain("La caja de la 2 estuvo apagada parte del día: faltan ventas.");
  });
});

describe("a shop whose stock is unknown", () => {
  const gap = (over: Partial<DayCloseRaw["currency"]["shops"][number]> = {}): Partial<DayCloseRaw> => ({
    currency: { shops: [{ shop_id: 2, gap_before: "2027-01-28", gap_on_day: false, ...over }], since: rows.currency!.since },
    // Shop 3 sold too, so that nothing else is in the way.
    sales: [...rows.sales!, sale(3, B, 250, 1, 0.4)],
    daily: [...rows.daily!, { shop_id: 3, tickets: 1, line_items: 1, revenue: 1, avg_basket: 1, gross_margin_eur: 0.4 }],
    payments: [...rows.payments!, { shop_id: 3, payment_method: "bizum", tickets: 1, total: 1 }],
    stock: [...rows.stock!.slice(0, 2), stock(3, B, { opening_grams: 3_000, sold_grams: 250, closing_grams: 2_750 })],
  });

  it("is named, and the headline never says it all adds up", () => {
    const view = build(gap(), { openDay: true, now: at("20:00") });
    expect(dayVerdict(view, "20:00")).toEqual({
      tone: "warn",
      text: "Las tiendas 1 y 3 cuadran al gramo, según lo registrado. No se sabe el stock de la 2. Datos hasta las 20:00.",
    });
    expect(view.stockFixes).toEqual([{ shopIndex: 1, day: "2027-01-28", canMarkClosed: true }]);
  });

  it("offers the fix on the screen, and the way back once marked", () => {
    const screen = (view: DayCloseView) =>
      renderToStaticMarkup(createElement(DayCloseScreen, { view, today: DAY, defaultDay: DAY, now: at("20:00"), problem: null, buying: null, links: {} }));
    const html = screen(build(gap(), { openDay: true, now: at("20:00") }));
    for (const words of ["No se sabe el stock de Tienda 2", "El jueves 28 de enero no hay ningún ticket.", "No abrió ese día", "Empezar el stock de cero"]) expect(html).toContain(words);
    const marked = screen(build({ ...gap({ gap_before: null }), notOpened: [3], sales: [rows.sales![0]], daily: [rows.daily![0]], payments: [rows.payments![0]] }));
    expect(marked).toContain("Tienda 3 está marcada como no abierta este día.");
    expect(marked).toContain("Sí abrió");
  });

  it("can only be restarted after a day the till was switched halfway", () => {
    const view = build({ ...gap(), partDays: [{ shop_id: 2, day: "2027-01-30" }] }, { openDay: true, now: at("20:00") });
    expect(view.stockFixes).toEqual([{ shopIndex: 1, day: "2027-01-30", canMarkClosed: false }]);
  });

  it("is offered no fix while its till is off: nothing would last", () => {
    expect(build({ ...gap(), tillOff: [2] }, { openDay: true, now: at("20:00") }).stockFixes).toEqual([]);
  });

  it("offers the fix for what is wrong now, also on an earlier day", () => {
    const current = { day: "2027-02-03", currency: { shops: [{ shop_id: 2, gap_before: "2027-02-02", gap_on_day: false }], since: rows.currency!.since } };
    expect(build({ ...gap({ gap_before: null }), current }).stockFixes).toEqual([{ shopIndex: 1, day: "2027-02-02", canMarkClosed: true }]);
  });

  it("keeps the headline from saying it all adds up also when that shop was shut", () => {
    const view = build({ ...gap(), sales: [rows.sales![0], sale(3, B, 250, 1, 0.4)], daily: [rows.daily![0], gap().daily![2]], payments: [rows.payments![0], gap().payments![2]], stock: [rows.stock![0], stock(2, A, { opening_grams: 900, closing_grams: 900 }), gap().stock![2]], notOpened: [2] });
    expect(dayVerdict(view, "").text).toBe("Las tiendas 1 y 3 cuadran al gramo, según lo registrado. La 2 no abrió. No se sabe el stock de la 2.");
  });

  it("says the stock is counted from a restart, and asks for nothing more", () => {
    const view = build(gap({ gap_before: null, restarted: true, restart_day: DAY }), { openDay: true, now: at("20:00") });
    expect(dayVerdict(view, "20:00").text).toBe("Las tiendas 1 y 3 cuadran al gramo, según lo registrado. El stock de la 2 se cuenta desde hoy. Datos hasta las 20:00.");
    expect(view.stockFixes).toEqual([]);
  });

  it("reads as not opened once marked so", () => {
    const view = build({
      ...gap({ gap_before: null }),
      sales: [rows.sales![0]],
      daily: [rows.daily![0]],
      payments: [rows.payments![0]],
      stock: [rows.stock![0], stock(2, A, { opening_grams: 900, closing_grams: 900 }), stock(3, B, { opening_grams: 3_000, closing_grams: 3_000 })],
      notOpened: [2, 3],
    });
    expect(view.shops.map((s) => [s.state, s.closure])).toEqual([
      ["detail", null],
      ["closed", "No abrió"],
      ["closed", "No abrió"],
    ]);
    expect(dayVerdict(view, "").text).toBe("Cuadra al gramo, según lo registrado. La 2 y la 3 no abrieron.");
  });
});
