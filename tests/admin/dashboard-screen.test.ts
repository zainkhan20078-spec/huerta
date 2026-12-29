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
  marginPercentOf,
  todayNotes,
  todaySentence,
  todayState,
  weekTable,
  type DashboardInputs,
  type DashboardSales,
} from "@/lib/admin/dashboard";
import type { DailyShopSalesDto, DashboardDto, TransferDto } from "@/lib/admin/dashboard";
import type { ShopId } from "@/lib/contracts";
import { normalizeShops } from "@/lib/shops";

/** §S7, the owner's "Resumen": what is known of each day, and how it is said. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/app/admin/actions", () => ({ approveTransfer: vi.fn(), rejectTransfer: vi.fn() }));

const TODAY = "2026-12-28";
const SHOPS = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));
const row = (day: string, shop_id: ShopId, tickets: number, revenue: number, gross_margin_eur: number | null = 0): DailyShopSalesDto => ({ day, shop_id, tickets, revenue, avg_basket: 0, gross_margin_eur });
const three = (day: string, factor = 1) => [row(day, 1, 10 * factor, 100.1 * factor, 30.03 * factor), row(day, 2, 5 * factor, 49.95 * factor, 10 * factor), row(day, 3, 4 * factor, 40 * factor, 20 * factor)];
/** Every day but Christmas. */
const WEEK = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-27"].flatMap((d) => three(d));

function sales(over: Partial<DashboardInputs> = {}): DashboardSales {
  const shops = over.shops ?? SHOPS;
  const rows = over.sales ?? [...three(TODAY), ...WEEK];
  const inputs: DashboardInputs = {
    today: TODAY,
    shops,
    sales: rows,
    // Unless a test says otherwise, every line has a cost.
    costed: rows.map((r) => ({ day: r.day, shop_id: r.shop_id, cost_known_revenue: r.gross_margin_eur === null ? 0 : r.revenue, margin: r.gross_margin_eur ?? 0, lines_without_cost: 0 })),
    closures: new Map([["2026-12-25", "Navidad"]]),
    closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: [] })),
    ...over,
  };
  return { today: inputs.today, asOf: "2026-12-28T12:42:00.000Z", shops, days: buildDashboardDays(inputs) };
}
const spoken = (m: { label: string; cells: string[]; total: string }) => [m.label, ...m.cells, m.total].join(" | ");

describe("margin %", () => {
  // 5 kg at 2 €/kg costing 1 €/kg (4.78 € with IVA and recargo) and 5 kg of a product without a cost.
  const view = () => sales({ sales: [row(TODAY, 1, 2, 20, 4.78)], costed: [{ day: TODAY, shop_id: 1, cost_known_revenue: 10, margin: 4.775, lines_without_cost: 1 }] });

  it("is over the sales with a known cost, as in the day close and the message", () => {
    expect(marginPercentOf(view().days[0].shops)).toBe(48);
    expect(weekTable(view(), "margin").rows[0].beside).toBe("48");
  });

  it("says how many lines it leaves out", () => {
    expect(todayNotes(view(), dayMeasures(view(), view().days[0]))).toContain("El margen no cuenta 1 línea sin coste.");
    expect(weekTable(view(), "margin").notes).toContain("El margen no cuenta 1 línea sin coste.");
    expect(weekTable(view(), "tickets").notes).not.toContain("El margen no cuenta 1 línea sin coste.");
  });

  it("is unknown, not 0 %, when nothing sold has a cost", () => {
    const none = sales({ sales: [row(TODAY, 1, 1, 10, null)], costed: [{ day: TODAY, shop_id: 1, cost_known_revenue: 0, margin: 0, lines_without_cost: 1 }] });
    expect(marginPercentOf(none.days[0].shops)).toBeNull();
  });
});

describe("the days", () => {
  it("are today and the seven before it, newest first, each with every shop", () => {
    const { days } = sales({ sales: [...three(TODAY), row("2026-12-01", 1, 99, 999)] });
    expect(days.map((d) => d.day)).toEqual(["2026-12-28", "2026-12-27", "2026-12-26", "2026-12-25", "2026-12-24", "2026-12-23", "2026-12-22", "2026-12-21"]);
    expect(days.every((d) => d.shops.length === 3)).toBe(true);
  });

  it("tell a day nobody recorded from one on which nothing was sold", () => {
    const { days } = sales({ sales: three("2026-12-26"), closingDays: SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: s.id === 2 ? [0] : [] })) });
    // Today has only begun; Sunday was shop 2's day off; nobody knows what the others sold.
    expect(days[0].shops.map((f) => f.tickets)).toEqual([0, 0, 0]);
    expect(days[1].shops.map((f) => f.tickets)).toEqual([null, 0, null]);
    expect(days[3]).toMatchObject({ closed: "Navidad", shops: [{ tickets: 0 }, { tickets: 0 }, { tickets: 0 }] });
  });

  it("have no margin without a single cost, which is not a margin of 0 €", () => {
    const { days } = sales({ sales: [row(TODAY, 1, 2, 20, null)] });
    expect(days[0].shops[0]).toMatchObject({ revenueCents: 2_000, tickets: 2, marginCents: null });
    expect(marginPercentOf([days[0].shops[0]])).toBeNull();
  });
});

describe("a shop whose till is off", () => {
  const today = (over: Partial<DashboardInputs> = {}) => sales({ sales: [...three(TODAY).slice(0, 2), ...WEEK], ...over }).days[0];

  it("is unknown today, never 0", () => {
    expect(today({ tillOff: [3] }).shops[2]).toMatchObject({ revenueCents: null, tickets: null });
    // With its till on it has simply not sold yet.
    expect(today().shops[2]).toMatchObject({ revenueCents: 0, tickets: 0 });
  });

  it("is nothing sold on a day the owner said it did not open", () => {
    expect(today({ tillOff: [3], notOpened: [{ day: TODAY, shop_id: 3 }] }).shops[2]).toMatchObject({ revenueCents: 0, tickets: 0 });
  });

  it("is a closed day when every shop is off or did not open, weekly day or marked", () => {
    const off = SHOPS.map((s) => ({ id: s.id, name: s.name, weekdays: [1] }));
    expect(sales({ sales: WEEK, closingDays: off }).days[0].closed).toBe("Cierre semanal");
    const marked = sales({ sales: WEEK, notOpened: [1, 2, 3].map((shop_id) => ({ day: TODAY, shop_id })) });
    expect(todaySentence(marked)).toContain("Hoy no abrió ninguna tienda.");
    expect(weekTable(marked, "revenue").rows[0].closed).toBe("No abrió ninguna tienda");
  });
});

describe("the shops together", () => {
  it("get their average ticket and margin from the sums, never an average of averages", () => {
    const [today] = sales().days;
    // 190.05 € in 19 tickets; 60.03 € of margin.
    expect([averageOf(today.shops), marginPercentOf(today.shops)]).toEqual([1_000, 32]);
    expect([averageOf([]), marginPercentOf([{ revenueCents: 0, tickets: 0, marginCents: 0, costedCents: 0, costedMargin: 0, linesWithoutCost: 0 }])]).toEqual([null, 0]);
  });

  it("leave out of an average the shop that gives only its total", () => {
    const view = sales({ sales: three(TODAY).slice(0, 2), totals: [{ day: TODAY, shop_id: 3, revenue: 500 }] });
    expect(dayMeasures(view, view.days[0]).slice(0, 4).map(spoken)).toEqual(["Tickets | 10 | 5 | s/d | 15", "Ticket medio, € | 10,01 | 9,99 | s/d | 10,00", "Margen, € | 30,03 | 10,00 | s/d | 40,03", "Margen, % | 30 | 20 | s/d | 27"]);
    // Its money is known, and in the sum.
    expect(daySum(view, view.days[0]).result.value).toBe("650,05");
    expect(todayNotes(view, dayMeasures(view, view.days[0])).join(" ")).toContain("«s/d» es sin datos");
  });
});

describe("today", () => {
  it("is the sum of the shops, beside the same weekday last week", () => {
    const view = sales();
    expect(todaySentence(view)).toBe("Hasta las 13:42.");
    const { terms, result } = daySum(view, view.days[0]);
    expect(terms.map((t) => `${t.sign}${t.label} ${t.value}`)).toEqual(["Tienda 1 100,10", "+Tienda 2 49,95", "+Tienda 3 40,00"]);
    expect(result).toEqual({ label: "Hoy", value: "190,05", unit: "€" });
    expect(dayMeasures(view, view.days[0]).at(-1)).toEqual({ label: "Lunes pasado, todo el día, €", cells: ["100,10", "49,95", "40,00"], total: "190,05" });
  });

  it("shows a dash, not a zero, for a shop that has not sold yet", () => {
    const view = sales({ sales: [...three(TODAY).slice(0, 2), ...WEEK] });
    expect(daySum(view, view.days[0]).terms[2].value).toBe("–");
    expect(dayMeasures(view, view.days[0]).map((m) => m.cells[2])).toEqual(["–", "–", "–", "–", "40,00"]);
  });

  it("before the first sale compares nothing with a sum of zeros: last week and yesterday", () => {
    const view = sales({ sales: WEEK });
    expect(todayState(view)).toEqual({ kind: "not_yet" });
    expect(todaySentence(view)).toBe("Todavía no hay ventas hoy.");
    expect(beforeFirstSale(view).map(spoken)).toEqual(["El lunes pasado, € | 100,10 | 49,95 | 40,00 | 190,05", "Ayer, domingo, € | 100,10 | 49,95 | 40,00 | 190,05"]);
  });

  it("on a closed day says why and shows the last day of trade", () => {
    const view = sales({ today: "2026-12-25", sales: WEEK });
    expect(todaySentence(view)).toBe("Cerrado hoy por Navidad. El último día de venta fue el jueves 24 de diciembre.");
    const state = todayState(view);
    if (state.kind !== "closed" || state.last === null) throw new Error("expected a closed day");
    expect(daySum(view, state.last).result.label).toBe("Jueves 24");
    // Last week's Friday is no comparison for a Thursday.
    expect(dayMeasures(view, state.last).map((m) => m.label)).toEqual(["Tickets", "Ticket medio, €", "Margen, €", "Margen, %"]);
  });

  it("explains a dash that comes from a holiday", () => {
    const view = sales({ closures: new Map([["2026-12-21", "San Valero (Zaragoza)"]]), sales: three(TODAY) });
    expect(todayNotes(view, dayMeasures(view, view.days[0]))[0]).toBe("El lunes pasado se cerró por San Valero.");
  });
});

describe("the week", () => {
  it("lists seven days in each measure, with the figure that explains it", () => {
    const view = sales();
    const table = weekTable(view, "revenue");
    expect(table.rows.map((r) => r.label)).toEqual(["Hoy", "Domingo 27", "Sábado 26", "Viernes 25", "Jueves 24", "Miércoles 23", "Martes 22"]);
    expect(table.rows[1]).toMatchObject({ short: "Dom 27", cells: ["100,10", "49,95", "40,00"], total: "190,05", beside: "60,03" });
    expect(table.rows[3].closed).toBe("Cerrado por Navidad");
    expect([weekTable(view, "margin").besideHead, weekTable(view, "margin").rows[1].beside]).toEqual(["Margen, %", "32"]);
    expect([weekTable(view, "tickets").besideHead, weekTable(view, "tickets").rows[1].total, weekTable(view, "tickets").rows[1].beside]).toEqual(["Ticket medio, €", "19", "10,00"]);
    expect(table.notes).toEqual([]);
  });

  it("names the shops its totals add up when one gives no tickets all week", () => {
    const days = [TODAY, "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-26", "2026-12-27"];
    const view = sales({ sales: days.flatMap((d) => three(d).slice(0, 2)), totals: days.map((day) => ({ day, shop_id: 3, revenue: 500 })) });
    expect([weekTable(view, "revenue").totalHead, weekTable(view, "tickets").totalHead]).toEqual(["Las 3", "1 y 2"]);
    expect(weekTable(view, "tickets").notes).toHaveLength(1);
  });
});

describe("the screen", () => {
  const mismatch = (i: number) => ({ shop_id: 2, product_id: `p${i}`, product_name: `Producto ${i}`, sold_price_per_kg: 1.59, list_price_per_kg: 1.79, lines: 5 });
  const html = (over: Partial<DashboardDto> = {}, props: { priceMismatches?: boolean; nothingWaits?: boolean; next?: { dayClose: string | null; buying: string | null }; view?: DashboardSales } = {}) => {
    const view = props.view ?? sales();
    const data: DashboardDto = { today: view.today, asOf: view.asOf, shops: [...view.shops], days: [...view.days], priceMismatches: [], draftCount: 5, ...over };
    return renderToStaticMarkup(
      createElement(DashboardScreen, { data, showMismatches: props.priceMismatches ?? true, nothingWaits: props.nothingWaits ?? true, next: props.next ?? { dayClose: "/admin/cierre", buying: "/admin/compra" } }),
    );
  };
  const text = (page: string) => page.replace(/<[^>]+>/g, "\n").replaceAll("\u00a0", " ");

  it("says that nothing waits after everything else, and only then", () => {
    expect(text(html()).trim()).toMatch(/No hay traspasos pendientes\.$/);
    expect(html({}, { nothingWaits: false })).not.toContain("traspasos");
  });

  it("counts the prices to look at in rows, and shows ten before the rest", () => {
    const page = html({ priceMismatches: Array.from({ length: 13 }, (_, i) => mismatch(i)) });
    expect(text(page)).toMatch(/Precios distintos hoy\s+13\s/);
    expect(text(page)).toContain("5 ventas a 1,59 €/kg. En la lista, a 1,79.");
    expect(text(page)).toContain("Ver los otros 3");
    expect(html({}, { priceMismatches: false })).not.toContain("Precios distintos");
    expect(html({}, { view: sales({ sales: WEEK }) })).toContain("Sin ventas que comparar todavía.");
  });

  it("offers the evening's steps only while their screens are switched on", () => {
    expect(html()).toContain('href="/admin/cierre"');
    const none = html({}, { next: { dayClose: null, buying: null } });
    expect(none).not.toContain("Al cerrar las tiendas");
    expect(html({}, { next: { dayClose: null, buying: "/admin/compra" } })).toContain("Compra para mañana");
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
