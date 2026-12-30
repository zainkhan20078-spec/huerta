import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DashboardScreen } from "@/components/admin/dashboard/DashboardScreen";
import { PendingTransfers } from "@/components/admin/dashboard/PendingTransfers";
import {
  averageOf,
  beforeFirstSale,
  buildDashboardDays,
  dayMeasures,
  daySum,
  firstRecord,
  marginPercentOf,
  missingDay,
  todayNotes,
  todaySentence,
  todayState,
  togetherHead,
  weekTable,
  type DashboardDto,
  type DashboardSales,
  type TransferDto,
  type WeekMeasure,
} from "@/lib/admin/dashboard";
import { normalizeShops } from "@/lib/shops";
import type { ShopDay } from "@/lib/shop-day";

/**
 * §S7, the owner's "Resumen", with the week W of the specification: two shops on their till (812,40 and
 * 745,10) and a third that sells on its scale and types its total (592,40). Missing is never zero, and
 * whatever a sum leaves out it names.
 */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/admin/actions", () => ({ approveTransfer: vi.fn(), rejectTransfer: vi.fn() }));

/** Monday; Sunday 27 and Christmas are closed days. */
const TODAY = "2026-12-28";
const DATES = ["2026-12-28", "2026-12-27", "2026-12-26", "2026-12-25", "2026-12-24", "2026-12-23", "2026-12-22", "2026-12-21"];
const SHUT = ["2026-12-27", "2026-12-25"];
const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));

function shopDay(shop_id: number, day: string, over: Partial<ShopDay> = {}): ShopDay {
  return {
    shop_id, day, state: "missing", opening: "open", today: day === TODAY, first_record: "2026-12-01", part_day: false, sells_on: "till",
    revenue: null, tickets: null, booking_id: null, covers_from: null, covers_to: null, scale_unused: false, lines: 0,
    gross_margin_eur: null, margin: null, cost_known_revenue: null, lines_without_cost: 0, ...over,
  };
}
const till = (shop: number, day: string, revenue: number, tickets: number, margin: number | null, over: Partial<ShopDay> = {}) =>
  shopDay(shop, day, { state: "detail", revenue, tickets, gross_margin_eur: margin, margin, cost_known_revenue: margin === null ? null : revenue, ...over });
const total = (day: string, revenue: number | null = 592.4, over: Partial<ShopDay> = {}) =>
  shopDay(3, day, { state: "total", sells_on: "scale", revenue, booking_id: "b", covers_from: day, covers_to: day, ...over });
const scale = (day: string, over: Partial<ShopDay> = {}) => shopDay(3, day, { sells_on: "scale", ...over });
const shut = (shop: number, day: string, over: Partial<ShopDay> = {}) => shopDay(shop, day, { state: "closed", opening: "closed", ...over });
const unsold = (shop: number, day: string, over: Partial<ShopDay> = {}) => shopDay(shop, day, { state: "not_yet", revenue: 0, tickets: 0, gross_margin_eur: 0, margin: 0, cost_known_revenue: 0, ...over });

function week(): ShopDay[] {
  return DATES.flatMap((day) =>
    SHUT.includes(day)
      ? [1, 2, 3].map((shop) => shut(shop, day, { sells_on: shop === 3 ? "scale" : "till" }))
      : [till(1, day, 812.4, 80, 243.72), till(2, day, 745.1, 74, 223.53), total(day)],
  );
}

interface Over {
  /** Rows that replace those of week W, by shop and day. */
  days?: readonly ShopDay[];
  today?: string;
  typesTotals?: readonly number[];
  closures?: ReadonlyMap<string, string>;
  rows?: readonly ShopDay[];
}

function sales({ days = [], today = TODAY, typesTotals = [3], closures = new Map([["2026-12-25", "Navidad"]]), rows = week() }: Over = {}): DashboardSales {
  const merged = rows.map((r) => days.find((d) => d.shop_id === r.shop_id && d.day === r.day) ?? r);
  return {
    today,
    asOf: "2026-12-28T13:30:00.000Z",
    shops: SHOPS,
    typesTotals,
    days: buildDashboardDays({ today, shops: SHOPS, days: merged, closures, closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: [0] })) }),
  };
}

const spoken = (m: { label: string; cells: string[]; total: string }) => [m.label, ...m.cells, m.total].join(" | ");
const terms = (view: DashboardSales) => daySum(view, view.days[0]).terms.map((t) => `${t.sign}${t.label} ${t.value}`);
const sum = (view: DashboardSales) => daySum(view, view.days[0]).result;
const row = (view: DashboardSales, day: string, by: WeekMeasure = "revenue") => {
  const r = weekTable(view, by).rows.find((w) => w.day === day);
  return r === undefined ? undefined : r.closed ?? [...r.cells, r.total, r.beside].join(" | ");
};
const notes = (view: DashboardSales, by: WeekMeasure = "revenue") => weekTable(view, by).notes;
const TOTAL_ONLY = "De la Tienda 3 solo se sabe el total: los tickets y el margen no la cuentan.";

describe("a week with one shop on its scale (test 1)", () => {
  it("adds today's money of all three, and tickets and margin of the two that have them", () => {
    const view = sales();
    expect(terms(view)).toEqual(["Tienda 1 812,40", "+Tienda 2 745,10", "+Tienda 3 592,40"]);
    expect(sum(view)).toEqual({ label: "Hoy", value: "2.149,90", unit: "€" });
    expect(dayMeasures(view, view.days[0]).slice(0, 4).map(spoken)).toEqual([
      "Tickets | 80 | 74 | s/d | 154",
      "Ticket medio, € | 10,16 | 10,07 | s/d | 10,11",
      "Margen, € | 243,72 | 223,53 | s/d | 467,25",
      "Margen sobre venta, % | 30 | 30 | s/d | 30",
    ]);
    expect(togetherHead(view)).toBe("Total");
  });

  it("says under the week, in each of its views and only there, what the scale's total does not tell", () => {
    const view = sales();
    for (const by of ["revenue", "margin", "tickets"] as const) expect(notes(view, by)).toEqual([TOTAL_ONLY]);
    expect(todayNotes(view, dayMeasures(view, view.days[0]))).toEqual([]);
    expect(row(view, TODAY)).toBe("812,40 | 745,10 | 592,40 | 2.149,90 | 467,25");
    expect(row(view, TODAY, "tickets")).toBe("80 | 74 | s/d | 154 | 10,11");
    expect(row(view, "2026-12-27")).toBe("Cerrado por descanso semanal");
    expect(weekTable(view, "revenue").totalHead).toBe("Total");
  });
});

describe("a scale shop with its products typed in on some of the days", () => {
  const typed = (day: string) => total(day, 592.4, { state: "detail", gross_margin_eur: 180, margin: 180, cost_known_revenue: 592.4 });

  it("says of which day the margin counts it, and of which it does not", () => {
    const view = sales({ days: [typed("2026-12-24")] });
    expect(row(view, "2026-12-24", "margin")).toContain(" | 180,00 | ");
    expect(notes(view, "margin")).toEqual([
      "De la Tienda 3 solo se sabe el total, menos el jueves 24: los demás días los tickets y el margen no la cuentan.",
      "De la Tienda 3 no se sabe el número de tickets.",
    ]);
    // Where it is on every day there is nothing to tell apart.
    const all = sales({ days: DATES.filter((day) => !SHUT.includes(day)).map(typed) });
    expect(notes(all, "margin")).toEqual(["De la Tienda 3 no se sabe el número de tickets."]);
  });
});

describe("today still running (test 2)", () => {
  const running = (typesTotals: readonly number[] = [3]) => sales({ days: [till(1, TODAY, 449.36, 72, 166.61), till(2, TODAY, 446.03, 67, 164.61), scale(TODAY)], typesTotals });

  it("says when the scale's money comes, and names it out of the sum", () => {
    const view = running();
    expect(terms(view)).toEqual(["Tienda 1 449,36", "+Tienda 2 446,03", "+Tienda 3 total al cerrar"]);
    expect(daySum(view, view.days[0]).terms[2].words).toBe(true);
    expect(sum(view)).toEqual({ label: "Hoy, sin la 3", value: "895,39", unit: "€" });
    // Every column of the last line adds the same two shops, last week's too.
    expect(togetherHead(view)).toBe("Total 1 y 2");
    expect(dayMeasures(view, view.days[0]).at(-1)).toMatchObject({ cells: ["812,40", "745,10", "592,40"], total: "1.557,50" });
    expect(todaySentence(view)).toBe("Hasta las 14:30.");
    expect(row(view, TODAY)).toBe("449,36 | 446,03 | total al cerrar | 895,39 | 331,22");
    expect(row(view, TODAY, "margin")).toBe("166,61 | 164,61 | s/d | 331,22 | 37");
    expect(notes(view)).toEqual([TOTAL_ONLY]);
  });

  it("promises no total while totals are not typed, and says the shop has no data", () => {
    const view = running([]);
    expect(terms(view)[2]).toBe("+Tienda 3 s/d");
    expect(sum(view).label).toBe("Hoy, sin la 3");
    expect(todaySentence(view)).toBe("Hasta las 14:30. La Tienda 3 vende en la balanza: no hay datos de sus ventas.");
    expect(JSON.stringify([weekTable(view, "revenue"), view.days.map((d) => dayMeasures(view, d))])).not.toContain("al cerrar");
  });
});

describe("before anything is sold", () => {
  const morning = (days: ShopDay[], typesTotals: readonly number[] = [3]) => sales({ days, typesTotals });

  it("has no sum and no 'no sales' claim when no shop has a till (test 3)", () => {
    const off = (day: string) => [1, 2, 3].map((shop) => shopDay(shop, day, { sells_on: "scale" }));
    const view = sales({ rows: DATES.flatMap(off), typesTotals: [1, 2, 3] });
    expect(todayState(view).kind).toBe("not_yet");
    expect(todaySentence(view)).toBe("Las 3 tiendas venden en la balanza: su total se apunta al cerrar.");
  });

  it("speaks of the tills only, and of the scale beside them", () => {
    const view = morning([unsold(1, TODAY), unsold(2, TODAY), scale(TODAY)]);
    expect(todaySentence(view)).toBe("Todavía no hay ventas hoy en las tiendas 1 y 2. La Tienda 3 vende en la balanza: su total se apunta al cerrar.");
    expect(beforeFirstSale(view).map(spoken)).toEqual(["El lunes pasado, € | 812,40 | 745,10 | 592,40 | 2.149,90", "Ayer, domingo, € | – | – | – | –"]);
  });

  it("adds up the same shops in both columns, and says which", () => {
    const view = morning([unsold(1, TODAY), unsold(2, TODAY), scale(TODAY), scale("2026-12-21")]);
    expect(togetherHead(view)).toBe("Total 1 y 2");
    expect(beforeFirstSale(view).map((m) => m.total)).toEqual(["1.557,50", "–"]);
  });

  it("keeps the released sentence with every till on", () => {
    const view = morning([unsold(1, TODAY), unsold(2, TODAY), unsold(3, TODAY)], []);
    expect(todaySentence(view)).toBe("Todavía no hay ventas hoy.");
  });

  it("claims no zero once a till without a ticket is missing data", () => {
    const view = morning([shopDay(1, TODAY), shopDay(2, TODAY), shopDay(3, TODAY)], []);
    expect(todaySentence(view)).toBe("Hoy no hay ningún ticket: no hay datos de ventas.");
  });
});

describe("a day nobody typed (test 4)", () => {
  const view = sales({ days: [scale("2026-12-26")] });

  it("is s/d, is left out by name and has its key", () => {
    expect(row(view, "2026-12-26")).toBe("812,40 | 745,10 | s/d | 1.557,50 | 467,25");
    expect(notes(view)).toContain("Sin datos de ventas (s/d): Tienda 3 el sábado 26. El total de ese día no la cuenta.");
    expect(missingDay(view)).toBe("2026-12-26");
  });

  it("lists every shop and day", () => {
    const more = sales({ days: [scale("2026-12-26"), scale("2026-12-22"), shopDay(2, "2026-12-24")] });
    expect(notes(more)).toContain("Sin datos de ventas (s/d): Tienda 3 el sábado 26 y el martes 22; Tienda 2 el jueves 24. Esos totales no las cuentan.");
    expect(missingDay(more)).toBe("2026-12-26");
  });

  it("is said of a shop that has nothing all week in one sentence", () => {
    const none = sales({ days: DATES.filter((d) => !SHUT.includes(d)).map((d) => (d === TODAY ? shopDay(2, d, { state: "missing" }) : shopDay(2, d))) });
    expect(notes(none)).toContain("La Tienda 2 no tiene datos de ventas estos días.");
    expect(weekTable(none, "revenue").totalHead).toBe("Total 1 y 3");
  });

  it("asks nothing where the owner has not said whether the shop opens", () => {
    const unset = sales({ days: [shopDay(2, "2026-12-26", { opening: "unset" })] });
    expect(notes(unset)).toContain("No se sabe si la Tienda 2 abrió el sábado 26.");
    expect(missingDay(unset)).toBeNull();
    // A shop on its scale still gets the key: somebody has to type it.
    expect(missingDay(sales({ days: [scale("2026-12-26", { opening: "unset" })] }))).toBe("2026-12-26");
  });
});

describe("a shop that rests (test 5)", () => {
  const view = sales({ days: [shut(2, TODAY)] });

  it("is a dash on the slate and 'cerrada' in the week, with no note and no key", () => {
    expect(terms(view)[1]).toBe("+Tienda 2 –");
    expect(sum(view)).toEqual({ label: "Hoy", value: "1.404,80", unit: "€" });
    expect(averageOf(view.days[0].shops)).toBe(1_016);
    for (const by of ["revenue", "margin", "tickets"] as const) expect(row(view, TODAY, by)?.split(" | ")[1]).toBe("cerrada");
    expect(notes(view)).toEqual([TOTAL_ONLY]);
    expect(missingDay(view)).toBeNull();
  });
});

describe("two days typed together (test 6)", () => {
  const sunday = shut(3, "2026-12-27", { sells_on: "scale" });
  const saturday = total("2026-12-26", null, { covers_to: TODAY });
  const view = sales({ days: [total(TODAY, 1204.8, { covers_from: "2026-12-26" }), sunday, saturday] });

  it("has its money once, on the last day", () => {
    expect(row(view, TODAY)).toBe("812,40 | 745,10 | 1.204,80 | 2.762,30 | 467,25");
    expect(row(view, "2026-12-26")).toBe("812,40 | 745,10 | con el 28 | 1.557,50 | 467,25");
    expect(row(view, "2026-12-27")).toBe("Cerrado por descanso semanal");
    expect(notes(view)).toContain("El total de la Tienda 3 del lunes 28 es de dos días, con el sábado 26.");
    expect(notes(view).join(" ")).not.toContain("Sin datos");
    expect(missingDay(view)).toBeNull();
  });
});

describe("a till off for part of the day (test 7)", () => {
  it("keeps its figures and says that sales are missing", () => {
    const view = sales({ days: [till(1, TODAY, 812.4, 80, 243.72, { part_day: true })] });
    expect(terms(view)[0]).toBe("Tienda 1 812,40");
    expect(notes(view)).toContain("El lunes 28 la caja de la 1 estuvo apagada parte del día: faltan ventas.");
  });
});

describe("the first days (test 8)", () => {
  const since = (first_record: string | null) => sales({ rows: week().map((r) => ({ ...r, first_record })) });

  it("starts the week at the first record", () => {
    expect(weekTable(since("2026-12-26"), "revenue").rows.map((r) => r.label)).toEqual(["Hoy", "Domingo 27", "Sábado 26"]);
    expect(weekTable(since(TODAY), "revenue").rows).toEqual([]);
    expect(firstRecord(since(null))).toBeNull();
  });

  it("asks for no day before it", () => {
    const view = sales({ rows: week().map((r) => ({ ...r, first_record: "2026-12-28" })), days: [scale("2026-12-26", { first_record: TODAY })] });
    expect(missingDay(view)).toBeNull();
  });
});

describe("a till without a ticket at closing time (test 9)", () => {
  it("is nothing sold at 21:29 and unknown at 21:31", () => {
    const before = sales({ days: [unsold(2, TODAY)] });
    expect([terms(before)[1], sum(before).label]).toEqual(["+Tienda 2 –", "Hoy"]);
    const after = sales({ days: [shopDay(2, TODAY)] });
    expect([terms(after)[1], sum(after).label, sum(after).value]).toEqual(["+Tienda 2 s/d", "Hoy, sin la 2", "1.404,80"]);
    expect(notes(after)).toContain("Sin datos de ventas (s/d): Tienda 2 hoy. El total de ese día no la cuenta.");
  });
});

describe("a scale that was not used (test 10)", () => {
  it("is a real zero", () => {
    const view = sales({ days: [total(TODAY, 0, { scale_unused: true, tickets: 0, gross_margin_eur: 0, margin: 0, cost_known_revenue: 0 })] });
    expect(terms(view)[2]).toBe("+Tienda 3 –");
    expect(sum(view)).toEqual({ label: "Hoy", value: "1.557,50", unit: "€" });
  });
});

describe("margin %", () => {
  // 5 kg at 2 €/kg costing 1 €/kg (4.78 € with IVA and recargo) and 5 kg of a product without a cost.
  const view = () => sales({ days: [till(1, TODAY, 20, 2, 4.78, { cost_known_revenue: 10, margin: 4.775, lines_without_cost: 1 }), shut(2, TODAY), shut(3, TODAY)] });

  it("is over the sales with a known cost, and says how many lines it leaves out", () => {
    expect(marginPercentOf(view().days[0].shops)).toBe(48);
    expect(weekTable(view(), "margin").rows[0].beside).toBe("48");
    expect(todayNotes(view(), dayMeasures(view(), view().days[0]))).toContain("El margen no cuenta 1 línea sin coste.");
    expect(notes(view(), "margin")).toContain("El margen no cuenta 1 línea sin coste.");
    expect(notes(view(), "tickets")).not.toContain("El margen no cuenta 1 línea sin coste.");
  });

  it("is unknown, not 0 %, when nothing sold has a cost", () => {
    const none = sales({ days: [till(1, TODAY, 10, 1, null, { lines_without_cost: 1 }), shut(2, TODAY), shut(3, TODAY)] });
    expect(marginPercentOf(none.days[0].shops)).toBeNull();
    expect(notes(none, "margin")).toContain("«s/d» es sin datos: el total solo suma las tiendas que los tienen.");
  });
});

describe("a closed day", () => {
  it("says why and shows the last day of trade", () => {
    const view = sales({ today: "2026-12-25", rows: DATES.slice(3).flatMap((day) => (day === "2026-12-25" ? [1, 2, 3].map((s) => shut(s, day)) : [till(1, day, 812.4, 80, 243.72), till(2, day, 745.1, 74, 223.53), total(day)])) });
    expect(todaySentence(view)).toBe("Cerrado hoy por Navidad. El último día de venta fue el jueves 24 de diciembre.");
    const state = todayState(view);
    if (state.kind !== "closed" || state.last === null) throw new Error("expected a closed day");
    expect(daySum(view, state.last).result.label).toBe("Jueves 24");
  });
});

describe("the screen", () => {
  const mismatch = (i: number) => ({ shop_id: 2, product_id: `p${i}`, product_name: `Producto ${i}`, sold_price_per_kg: 1.59, list_price_per_kg: 1.79, lines: 5 });
  const DAY_CLOSE = { dayClose: "/admin/cierre", buying: "/admin/compra" };
  const html = (over: Partial<DashboardDto> = {}, props: { view?: DashboardSales; showMismatches?: boolean; nothingWaits?: boolean; next?: { dayClose: string | null; buying: string | null }; scanning?: boolean } = {}) => {
    const view = props.view ?? sales();
    const data: DashboardDto = { ...view, shops: [...view.shops], days: [...view.days], typesTotals: [...view.typesTotals], closingDaysUnset: false, priceMismatches: [], draftCount: 5, ...over };
    return renderToStaticMarkup(
      createElement(DashboardScreen, { data, showMismatches: props.showMismatches ?? true, nothingWaits: props.nothingWaits ?? true, scanning: props.scanning ?? true, next: props.next ?? DAY_CLOSE }),
    );
  };
  const text = (page: string) => page.replace(/<[^>]+>/g, "\n").replaceAll("\u00a0", " ");

  it("says that nothing waits after everything else, and only then", () => {
    expect(text(html()).trim()).toMatch(/No hay traspasos pendientes\.$/);
    expect(html({}, { nothingWaits: false })).not.toContain("traspasos");
  });

  it("counts the prices to look at, and speaks only of the tablets where a shop has no till", () => {
    const page = html({ priceMismatches: Array.from({ length: 13 }, (_, i) => mismatch(i)) });
    expect(text(page)).toMatch(/Precios distintos hoy\s+13\s/);
    expect(text(page)).toContain("Ver los otros 3");
    expect(text(html())).toContain("En las tablets todo se ha cobrado al precio de lista.");
    const tills = sales({ days: [till(3, TODAY, 100, 4, 20)], typesTotals: [] });
    expect(text(html({}, { view: tills }))).toContain("Todo se ha cobrado al precio de lista.");
    expect(html({}, { view: sales({ rows: DATES.flatMap((d) => [1, 2, 3].map((s) => shopDay(s, d, { sells_on: "scale" }))) }) })).not.toContain("Precios distintos");
    expect(html({}, { showMismatches: false })).not.toContain("Precios distintos");
  });

  it("offers the evening's steps only while their screens are switched on", () => {
    expect(html()).toContain('href="/admin/cierre"');
    const none = html({}, { next: { dayClose: null, buying: null } });
    expect(none).not.toContain("Al cerrar las tiendas");
  });

  it("has a key for the day that is missing while the day close is on", () => {
    const view = sales({ days: [scale("2026-12-26")] });
    expect(html({}, { view })).toContain('href="/admin/cierre?dia=2026-12-26"');
    expect(text(html({}, { view }))).toContain("Cierre del sábado 26");
    expect(html({}, { view, next: { dayClose: null, buying: null } })).not.toContain("dia=2026-12-26");
  });

  it("asks for the closing days while they are not set", () => {
    expect(html()).not.toContain("Días de cierre");
    const page = html({ closingDaysUnset: true });
    expect(page).toContain('href="/admin/ajustes#cierre-semanal"');
    expect(text(page)).toContain("Di qué días cierra cada tienda");
  });

  it("has one sentence and one key, and no s/d, on the first day", () => {
    const view = sales({ rows: DATES.flatMap((d) => [1, 2, 3].map((s) => shopDay(s, d, { first_record: null, opening: "unset" }))) });
    const drafts = text(html({}, { view }));
    expect(drafts).toContain("Hay 5 productos por publicar. Al publicarlos entran en las tiendas.");
    expect(drafts).toContain("Publicar los precios");
    const nothing = text(html({ draftCount: 0 }, { view }));
    expect(nothing).toContain("Todavía no hay nada apuntado. Empieza por la factura de hoy: de ella salen los productos, las cajas y los precios.");
    expect(nothing).toContain("Escanear la factura de hoy");
    expect(text(html({ draftCount: 0 }, { view, scanning: false }))).toContain("Añadir mercancía a mano");
    for (const page of [drafts, nothing]) {
      expect(page).not.toContain("s/d");
      expect(page).not.toContain("Últimos 7 días");
      expect(page).not.toContain("Cierre del día");
    }
  });

  it("repeats no unit in the cells of its tables", () => {
    const cells = [...html().matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(cells.length).toBeGreaterThan(40);
    expect(cells.filter((c) => /[%€]/.test(c))).toEqual([]);
  });
});

describe("the transfers", () => {
  const transfer = (over: Partial<TransferDto> = {}): TransferDto => ({ id: "t1", from_shop_id: 3, to_shop_id: 1, product_id: "p", product_name: "Kiwi", crates_requested: 1, grams_amount: 5_000, requested_at: "2026-12-28T11:58:00Z", requested_by: "Caja Shop 1", status: "pending", ...over });
  const html = (...transfers: TransferDto[]) => renderToStaticMarkup(createElement(PendingTransfers, { transfers, shops: SHOPS, today: TODAY }));
  const text = (page: string) => page.replace(/<[^>]+>/g, "\n").replaceAll("\u00a0", " ");

  it("wait one per row, each with who asks whom, for how much and since when", () => {
    const page = text(html(transfer(), transfer({ id: "t2", requested_by: "Pilar", requested_at: "2026-12-27T18:20:00Z" })));
    expect(page).toMatch(/Traspasos pendientes\s+2\s/);
    expect(page).toContain("Tienda 1 pide 1 caja de Kiwi a Tienda 3");
    // The shop's own till is not said to have asked.
    expect(page).toContain("5,000 kg, pedido hoy a las 12:58");
    expect(page).toContain("5,000 kg, pedido por Pilar el domingo 27 de diciembre a las 19:20");
  });

  it("keep their row once decided, with the answer where the keys were", () => {
    const page = html(transfer({ status: "approved" }), transfer({ id: "t2", product_name: "Nuez" }), transfer({ id: "t3", status: "rejected" }));
    // Three rows, one of them still to decide and counted.
    expect(page.match(/<li/g)).toHaveLength(3);
    expect(page.match(/<article/g)).toHaveLength(1);
    expect(text(page)).toMatch(/Traspasos pendientes\s+1\s[\s\S]*Kiwi[\s\S]*Aprobado[\s\S]*Nuez[\s\S]*Rechazar[\s\S]*Aprobar[\s\S]*Kiwi[\s\S]*Rechazado/);
    // As tall as the keys they replace.
    expect(page.match(/<p tabindex="-1" class="[^"]*\bmin-h-16\b/g)).toHaveLength(2);
    expect(text(html(transfer({ status: "approved" })))).not.toContain("pendientes");
  });

  it("are not there at all when there are none", () => {
    expect(html()).toBe("");
  });
});
