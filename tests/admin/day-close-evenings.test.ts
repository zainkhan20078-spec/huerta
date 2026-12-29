import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DayCloseScreen } from "@/components/admin/day-close/DayCloseScreen";
import { changeSentence, seenOf } from "@/lib/day-close/changed";
import { dayCloseCsv } from "@/lib/day-close/csv";
import { shopEvenings } from "@/lib/day-close/evening";
import { dayShopTable } from "@/lib/day-close/shop-table";
import type { DayCloseView } from "@/lib/day-close/types";
import { NO_FILTER } from "@/lib/day-close/view";
import { daySums, dayVerdict, nothingToReview, smallPrint } from "@/lib/day-close/words";
import { EVENING_DAY, eveningRaw, eveningShopDay, eveningView } from "../fixtures/evening";

/** Cierre when a shop gives only its total, gives nothing, or sells nothing product by product: missing is never zero. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/components/admin/day-close/actions", () => ({ markShopNotOpened: vi.fn(), restartShopStock: vi.fn() }));

const LATER = "2026-12-29";
const spoken = (view: DayCloseView) => daySums(view).map((s) => [...s.terms.map((t) => `${t.sign}${t.label} ${t.value}`), `= ${s.result.label} ${s.result.value}`]);
const column = (view: DayCloseView, label: string) => dayShopTable(view).flatMap((g) => g.rows).find((r) => r.label.replaceAll("\u00a0", " ") === label);
const lines = (view: DayCloseView, today = EVENING_DAY) => shopEvenings(view, today)?.rows.map((r) => r.line);

/** Shop 3 sold on its scale and nobody typed the total: no booking, no money. */
const forgotten = (over: Parameters<typeof eveningShopDay>[2] = {}) => eveningShopDay(3, EVENING_DAY, { state: "missing", today: false, revenue: null, booking_id: null, covers_from: null, covers_to: null, ...over });
const past = [eveningShopDay(1, EVENING_DAY, { today: false }), eveningShopDay(2, EVENING_DAY, { today: false })];

describe("the evening with one shop on its scale (test 11)", () => {
  const view = eveningView();

  it("says only what adds up, with no alarm for the shop that gave its total", () => {
    expect(dayVerdict(view, "21:50")).toEqual({ tone: "none", text: "Los kilos cuadran al gramo en las tiendas 1 y 2, según lo registrado. Datos hasta las 21:50." });
    expect(view.review.filter((r) => r.shopIndex === 2)).toEqual([]);
  });

  it("keeps the green check once every shop that opened has closed, the scale shop among them", () => {
    const shut = (ids: number[]) => ({ ...view, closings: view.shops.map((shop) => ({ shop_id: shop.id, finished_at: ids.includes(shop.id) ? `${view.day}T20:00:00Z` : null })) as DayCloseView["closings"] });
    expect(dayVerdict(shut([1, 2, 3]), "21:50").tone).toBe("ok");
    expect(dayVerdict(shut([1, 2]), "21:50").tone).toBe("none");
  });

  it("keeps the day's sum first and whole: kilos of two shops, money of three", () => {
    expect(spoken(view)).toEqual([
      ["Había en 1 y 2 1.103,662", "+Entró 336,021", "+Traspasos 55,000", "−Vendido 656,825", "−Merma 4,470", "= Queda 833,388"],
      ["Efectivo en 1 y 2 655,46", "+Tarjeta 720,70", "+Bizum 181,34", "+Balanza de la 3 592,40", "= Ventas 2.149,90"],
    ]);
  });

  it("lists every shop, with words under the one that needs them", () => {
    const table = shopEvenings(view, EVENING_DAY);
    expect(table?.heads).toEqual(["Ventas, €"]);
    expect(table?.rows.map((r) => [r.name, r.cells[0].text, r.line, r.warn, r.notOpened, r.totalHref])).toEqual([
      ["Tienda 1", "812,40", null, false, false, null],
      ["Tienda 2", "745,10", null, false, false, null],
      ["Tienda 3", "592,40", "solo el total en euros", false, false, null],
    ]);
    expect(table?.total).toEqual({ label: "Total", cells: ["2.149,90"] });
  });

  it("shows what a total does not tell as s/d, never as 0", () => {
    for (const label of ["Efectivo", "Tarjeta", "Bizum", "Tickets (1 y 2)", "Margen (1 y 2)", "Queda", "Vendido"]) expect(column(view, label)?.cells[2], label).toBe("s/d");
    expect(column(view, "Balanza")).toMatchObject({ cells: ["–", "–", "592,40"], total: "592,40" });
    expect(column(view, "Ventas")).toMatchObject({ cells: ["812,40", "745,10", "592,40"], total: "2.149,90" });
  });

  it("draws no table while the day runs and no shop has closed", () => {
    const running = eveningView({ days: [eveningShopDay(1), eveningShopDay(2), forgotten({ today: true })] });
    expect(shopEvenings(running, EVENING_DAY)).toBeNull();
  });

  it("is as in the release with every shop on its till: no table, no scale, the short sentence", () => {
    const tills = eveningView(
      { days: [eveningShopDay(1), eveningShopDay(2), eveningShopDay(3, EVENING_DAY, { state: "closed", sells_on: "till", revenue: null, tickets: null, booking_id: null })], stock: eveningRaw().stock.slice(0, 2), transfer_records: [], received_records: [], currency: { shops: [], since: [] } },
      { openDay: false },
    );
    expect(shopEvenings(tills, LATER)).toBeNull();
    expect(column(tills, "Balanza")).toBeUndefined();
  });
});

describe("three shops on their scales (test 12)", () => {
  const typed = (shop: 1 | 2 | 3) => eveningShopDay(shop, EVENING_DAY, { state: "total", sells_on: "scale", tickets: null, booking_id: "b", covers_from: EVENING_DAY, covers_to: EVENING_DAY, gross_margin_eur: null, margin: null, cost_known_revenue: null });
  // Their scales sell without a record: nothing has left the recorded stock.
  const stock = eveningRaw().stock.map((r) => ({ ...r, sold_grams: 0, closing_grams: r.closing_grams + r.sold_grams }));
  const view = eveningView({ days: [typed(1), typed(2), typed(3)], sales: [], daily: [], payments: [], stock, typesTotals: [1, 2, 3] });

  it("has the money in the headline, one sum by shop and no warning", () => {
    expect(dayVerdict(view, "21:50")).toEqual({ tone: "none", text: "Las 3 han cerrado: 2.149,90 €. Datos hasta las 21:50." });
    expect(spoken(view)).toEqual([["Tienda 1 812,40", "+Tienda 2 745,10", "+Tienda 3 592,40", "= Ventas 2.149,90"]]);
    expect(smallPrint(view)).toContain("Producto a producto no se sabe: venden en la balanza.");
    expect(nothingToReview(view)).toBe("Nada por revisar. No hay ventas por producto que comprobar.");
  });
});

describe("a total nobody typed (tests 13 and 14)", () => {
  const view = eveningView({ days: [...past, forgotten()] }, { openDay: false });

  it("is amber, named out of the sum, and has its two keys", () => {
    expect(dayVerdict(view, "")).toEqual({ tone: "warn", text: "Los kilos cuadran al gramo en las tiendas 1 y 2, según lo registrado. De la 3 no hay datos de ventas." });
    expect(daySums(view).at(-1)?.result).toMatchObject({ label: "Ventas, sin la 3", value: "1.557,50" });
    const table = shopEvenings(view, LATER);
    expect(table?.rows[2]).toMatchObject({ line: "sin datos de ventas", warn: true, notOpened: true, totalHref: "/pos/3?cerrar=2026-12-28&paso=ventas" });
    expect(table?.rows[2].cells[0].text).toBe("s/d");
    expect(table?.total).toEqual({ label: "Total 1 y 2", cells: ["1.557,50"] });
    expect(view.review.filter((r) => r.shopIndex === 2).map((r) => [r.title, r.reason])).toEqual([["Tienda 3: sin datos de ventas", "No se apuntó el total de la balanza."]]);
  });

  it("can only be marked as not opened after 30 days, and asks nothing before the first record", () => {
    expect(shopEvenings(view, "2027-01-28")?.rows[2]).toMatchObject({ notOpened: true, totalHref: null });
    const before = eveningView({ days: [...past, forgotten({ first_record: "2026-12-29" })] }, { openDay: false });
    expect(shopEvenings(before, LATER)?.rows[2]).toMatchObject({ warn: false, notOpened: false, totalHref: null });
    expect(dayVerdict(before, "").tone).toBe("none");
  });

  it("promises nothing and warns of nothing while totals are not typed", () => {
    const off = eveningView({ days: [...past, forgotten()], typesTotals: [] }, { openDay: false });
    expect(shopEvenings(off, LATER)?.rows[2]).toMatchObject({ line: "sin datos de ventas", warn: false, totalHref: null });
    expect(dayVerdict(off, "").tone).toBe("none");
    expect(off.review.filter((r) => r.shopIndex === 2)).toEqual([]);
  });

  it("is nothing once the shop is marked as not opened", () => {
    const marked = eveningView({ days: [...past, forgotten({ state: "closed" })], notOpened: [3] }, { openDay: false });
    expect(dayVerdict(marked, "").tone).not.toBe("warn");
    expect(daySums(marked).at(-1)?.result.label).toBe("Ventas");
    expect(shopEvenings(marked, LATER)).toBeNull();
  });

  it("offers 'No abrió ese día' once on the screen, in the shop's row", () => {
    const till = eveningView({ days: [past[0], eveningShopDay(2, EVENING_DAY, { state: "missing", today: false, revenue: null, tickets: null }), eveningShopDay(3, EVENING_DAY, { today: false })], currency: { shops: [{ shop_id: 2, gap_before: null, gap_on_day: true }], since: eveningRaw().currency.since } }, { openDay: false });
    const html = renderToStaticMarkup(createElement(DayCloseScreen, { view: till, today: LATER, defaultDay: EVENING_DAY, now: new Date("2026-12-29T09:00:00+01:00"), problem: null, buying: null, links: {} }));
    expect(html.match(/No abrió ese día/g)).toHaveLength(1);
    expect(html).toContain("Empezar el stock de cero");
  });
});

describe("two days typed together (test 6)", () => {
  it("says where the money of the first day stands", () => {
    const saturday = eveningShopDay(3, EVENING_DAY, { today: false, revenue: null, covers_to: "2026-12-30" });
    const view = eveningView({ days: [...past, saturday] }, { openDay: false });
    expect(lines(view, "2026-12-31")?.[2]).toBe("su total está en el miércoles 30");
    expect(shopEvenings(view, "2026-12-31")?.total).toEqual({ label: "Total 1 y 2", cells: ["1.557,50"] });
    expect(dayVerdict(view, "").tone).toBe("none");
  });
});

describe("a scale day with its products typed in (test 17)", () => {
  it("adds up like any other, without tickets", () => {
    const sold = 3_000;
    const raw = eveningRaw();
    const view = eveningView({
      days: [eveningShopDay(1), eveningShopDay(2), eveningShopDay(3, EVENING_DAY, { state: "detail", gross_margin_eur: 180, margin: 180, cost_known_revenue: 592.4 })],
      products_sold: [{ product_id: raw.stock[2].product_id, product_name: "Naranja", category_bracket: "Fruta", sold_by: "weight", shop_id: 3, grams_sold: sold, units_sold: null, revenue: 592.4, till_grams: null, till_units: null, till_revenue: null, cost_eur: 412.4, gross_margin_eur: 180, lines_without_cost: 0, cost_known_revenue: 592.4 }],
      stock: [...raw.stock.slice(0, 2), { ...raw.stock[2], sold_grams: sold, closing_grams: raw.stock[2].closing_grams - sold }],
      currency: { shops: [], since: raw.currency.since },
    });
    expect(view.shops[2].verdict).toBe("balanced");
    expect(column(view, "Tickets (1 y 2)")?.cells[2]).toBe("s/d");
    expect(column(view, "Margen")).toMatchObject({ cells: ["243,72", "223,53", "180,00"], total: "647,25" });
    expect(lines(view)?.[2]).toBe("apuntado producto a producto");
    expect(daySums(view)[1].result.value).toBe("2.149,90");
  });

  // Its kilos are in the table and nobody knows its stock: of it "cuadra" is said of the money alone.
  it.each([["ok", "No se sabe el stock de la 3. El dinero de la 3 cuadra."], ["over", "No se sabe el stock de la 3."]])("never says the kilos fit where the stock is unknown (drawer %s)", (status, said) => {
    const raw = eveningRaw();
    const view = eveningView({
      days: [eveningShopDay(1), eveningShopDay(2), eveningShopDay(3, EVENING_DAY, { state: "detail", sells_on: "scale", tickets: null, booking_id: "b" })],
      tillOff: [3],
      products_sold: [{ product_id: raw.stock[2].product_id, product_name: "Naranja", category_bracket: "Fruta", sold_by: "weight", shop_id: 3, grams_sold: 3_000, units_sold: null, revenue: 592.4, till_grams: null, till_units: null, till_revenue: null, cost_eur: null, gross_margin_eur: null, lines_without_cost: 1, cost_known_revenue: null }],
      currency: { shops: [{ shop_id: 3, gap_before: null, gap_on_day: true }], since: raw.currency.since },
    });
    // The verdict reads of a drawer only whether it fits.
    const drawer = [null, null, { status }] as unknown as DayCloseView["drawer"];
    const { text } = dayVerdict({ ...view, drawer }, "");
    expect(text).toContain("Los kilos cuadran al gramo en las tiendas 1 y 2, según lo registrado.");
    expect(text).toContain(said);
    // Nor does the file add up a stock for it from the products that have one.
    const [head, ...body] = dayCloseCsv(view, view.products, NO_FILTER).replace(/^\uFEFF/, "").trim().split(/\r?\n/).map((l) => l.split(";").map((cell) => cell.replace(/^"|"$/g, "")));
    for (const name of ["Stock inicial", "Stock final"]) expect(body.at(-1)![head.indexOf(`Tienda 3 · ${name}`)], name).toBe("");
    expect(text.includes("El dinero")).toBe(status === "ok");
  });
});

describe("the download (tests 15 and 16)", () => {
  const rows = (view: DayCloseView) => dayCloseCsv(view, view.products, NO_FILTER).replace(/^\uFEFF/, "").trim().split(/\r?\n/).map((l) => l.split(";").map((cell) => cell.replace(/^"|"$/g, "")));

  it("adds exactly the shops the screen adds, and puts a total without products on a line of its own", () => {
    const view = eveningView();
    const [head, , scale, total] = rows(view);
    const at = (name: string) => head.indexOf(name);
    const value = (row: string[], name: string) => row[at(name)];
    expect(value(total, "Total (sin Tienda 3) · Recibido")).toBe("336,021");
    expect(value(total, "Total (sin Tienda 3) · Merma")).toBe("4,470");
    expect(value(total, "Total (sin Tienda 3) · Vendido")).toBe("656,825");
    expect(scale[0]).toBe("Balanza, sin detalle por producto");
    expect(value(scale, "Tienda 3 · Ventas (€)")).toBe("592,40");
    expect(scale.filter((cell) => cell !== "")).toEqual(["Balanza, sin detalle por producto", "592,40"]);
    expect(value(total, "Tienda 3 · Ventas (€)")).toBe("592,40");
    expect(value(total, "Tienda 3 · Vendido")).toBe("");
    expect(value(total, "Tienda 3 · Stock final")).toBe("");
  });

  it("names a shop whose stock alone is unknown", () => {
    const view = eveningView({ days: [eveningShopDay(1), eveningShopDay(2), eveningShopDay(3, EVENING_DAY, { state: "closed", revenue: null })], tillOff: [], currency: { shops: [{ shop_id: 2, gap_before: "2026-12-26", gap_on_day: false }], since: eveningRaw().currency.since }, stock: eveningRaw().stock.slice(0, 2) });
    const [head, , total] = rows(view);
    const i = head.indexOf("Total (sin Tienda 2) · Vendido");
    expect(total[i]).toBe("392,892");
  });
});

describe("what arrived since he looked (test 18)", () => {
  it("says the total that was typed", () => {
    const before = seenOf(eveningView({ days: [eveningShopDay(1), eveningShopDay(2), forgotten({ today: true })] }), new Date("2026-12-28T20:58:00+01:00"));
    const now = seenOf(eveningView(), new Date("2026-12-28T22:10:00+01:00"));
    expect(changeSentence(before, now)).toBe("Ha cambiado desde las 20:58: ha llegado el total de la Tienda 3, 592,40 €.");
    expect(changeSentence(now, now)).toBeNull();
  });
});
