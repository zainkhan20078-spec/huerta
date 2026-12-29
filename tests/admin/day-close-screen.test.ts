import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DayCloseScreen, dayCloseTitle } from "@/components/admin/day-close/DayCloseScreen";
import { shopsObject, shortShops, shortTotalOf, theOthers, theShops, totalOf } from "@/lib/admin/shop-words";
import type { Sum } from "@/lib/admin/sum";
import { buildDayClose, type DayCloseRaw } from "@/lib/day-close/build";
import { changeSentence, isCloseSeen, seenOf } from "@/lib/day-close/changed";
import { buildLedger, productSum, scopeLabel } from "@/lib/day-close/ledger";
import { dayShopTable, productShopTable } from "@/lib/day-close/shop-table";
import type { DayCloseView } from "@/lib/day-close/types";
import { daySums, dayVerdict, isQuietClosedDay, smallPrint } from "@/lib/day-close/words";
import { NO_FILTER, sortProducts, tableTotals } from "@/lib/day-close/view";
import { normalizeShops } from "@/lib/shops";
import { A, B, raw, sale, stock, typedTotal } from "../support/day-close-view";

/** What /admin/cierre says and shows: the verdict, the sums on slate, the shop table and the ledger. */

vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/components/admin/day-close/actions", () => ({ markShopNotOpened: vi.fn(), restartShopStock: vi.fn() }));

const DAY = "2027-02-01";
const NUMBERED = normalizeShops([1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` })));

/** Three shops that sold: everything is known and adds up. */
const complete: Partial<DayCloseRaw> = {
  sales: [sale(1, A, 1_000, 2, 0.66), sale(2, A, 500, 1, 0.33), sale(3, B, 250, 1, 0.4)],
  daily: [1, 2, 3].map((shop_id) => ({ shop_id, tickets: 1, line_items: 1, revenue: shop_id === 1 ? 2 : 1, avg_basket: 1, gross_margin_eur: 0.4 })),
  payments: [
    { shop_id: 1, payment_method: "cash", tickets: 1, total: 2 },
    { shop_id: 2, payment_method: "card", tickets: 1, total: 1 },
    { shop_id: 3, payment_method: "bizum", tickets: 1, total: 1 },
  ],
  currency: { shops: [], since: [] },
  received_records: [{ shop_id: 3, product_id: B, grams: 4_000 }],
  stock: [
    stock(1, A, { opening_grams: 5_000, sold_grams: 1_000, waste_grams: 300, closing_grams: 3_700 }),
    stock(2, A, { opening_grams: 900, sold_grams: 500, closing_grams: 400 }),
    stock(3, B, { received_grams: 4_000, sold_grams: 250, closing_grams: 3_750 }),
  ],
};
const build = (over: Partial<DayCloseRaw> = {}, openDay = false, shops = NUMBERED): DayCloseView => buildDayClose(DAY, shops, raw({ ...complete, ...over }), { openDay });

/** Shop 3 sells on its own scale and gave only the day's total; 2 kg went from it to shop 1. */
const onlyTotal: Partial<DayCloseRaw> = {
  sales: complete.sales?.filter((s) => s.shop_id !== 3),
  daily: complete.daily?.filter((s) => s.shop_id !== 3),
  payments: complete.payments?.filter((s) => s.shop_id !== 3),
  days: [typedTotal(3, DAY, 6)],
  typesTotals: [3],
  currency: { shops: [{ shop_id: 3, gap_before: null, gap_on_day: true }], since: [{ shop_id: 3, product_id: B, day: "2027-01-01" }] },
  transfer_records: [
    { shop_id: 1, product_id: B, in_grams: 2_000, out_grams: 0 },
    { shop_id: 3, product_id: B, in_grams: 0, out_grams: 2_000 },
  ],
  stock: [
    ...(complete.stock ?? []).filter((s) => s.shop_id !== 3),
    stock(1, B, { transfer_in_grams: 2_000, closing_grams: 2_000 }),
    stock(3, B, { opening_grams: 3_000, received_grams: 4_000, transfer_out_grams: 2_000, closing_grams: 5_000 }),
  ],
};

/** No sales per product from these shops. */
const without = (...ids: number[]): Partial<DayCloseRaw> => ({
  sales: complete.sales?.filter((s) => !ids.includes(s.shop_id)),
  daily: complete.daily?.filter((s) => !ids.includes(s.shop_id)),
  payments: complete.payments?.filter((s) => !ids.includes(s.shop_id)),
  currency: { shops: ids.map((shop_id) => ({ shop_id, gap_before: null, gap_on_day: true })), since: ids.map((shop_id) => ({ shop_id, product_id: shop_id === 3 ? B : A, day: "2027-01-01" })) },
});
const NAMED = normalizeShops(["Delicias", "San José", "Las Fuentes"].map((name, i) => ({ id: i + 1, name })));

const amount = (text: string) => (text === "–" ? 0 : Number(text.replaceAll(".", "").replace(",", ".").replace("−", "-")));
/** The terms with their signs, against the result printed after them. */
function addsUp({ terms, result }: Sum): void {
  const total = terms.reduce((acc, t) => acc + (t.sign === "−" ? -1 : 1) * amount(t.value), 0);
  expect(total, `${terms.map((t) => `${t.sign}${t.value}`).join(" ")} = ${result.value}`).toBeCloseTo(amount(result.value), 6);
}

describe("shops in words", () => {
  it("numbers shops that only have a number, and names the others", () => {
    expect([totalOf(["Tienda 1", "Tienda 2", "Tienda 3"], 3), totalOf(["Tienda 1", "Tienda 2"], 3), totalOf(["Delicias", "Actur"], 3)]).toEqual(["Las 3", "1 y 2", "Delicias y Actur"]);
    expect([theShops(["Tienda 1"]), theShops(["Tienda 1", "Tienda 2"]), theShops(["Delicias"])]).toEqual(["La Tienda 1", "Las tiendas 1 y 2", "Delicias"]);
    expect([theOthers(["Tienda 3"]), theOthers(["Tienda 1", "Tienda 3"]), shopsObject(["Tienda 2"]), shortShops(["Tienda 2"]), shortShops(["Actur"])]).toEqual(["La 3", "La 1 y la 3", "la Tienda 2", "la 2", "Actur"]);
    // Where there is no room for names, how many there are.
    expect([shortTotalOf(["Tienda 1", "Tienda 2"], 3), shortTotalOf(["Delicias", "Actur"], 3), shortTotalOf(["A", "B", "C"], 3)]).toEqual(["1 y 2", "2 de 3", "Las 3"]);
    // One shop with a name of its own: all are named.
    expect(theShops(["Tienda 1", "Actur"])).toBe("Tienda 1 y Actur");
  });
});

describe("the verdict", () => {
  it("adds up to the gram, by the records, and never says more than that", () => {
    const { tone, text } = dayVerdict(build(), "20:58");
    expect({ tone, text }).toEqual({ tone: "ok", text: "Cuadra al gramo, según lo registrado." });
    expect(dayVerdict(build({}, true), "13:42").text).toBe("Cuadra al gramo, según lo registrado. Datos hasta las 13:42.");
  });

  it("does not judge a shop without sales per product, and says which", () => {
    // A shop on its scale is no fault: its money is in its row, and no check is claimed for it.
    expect(dayVerdict(build(onlyTotal), "")).toEqual({ tone: "none", text: "Los kilos cuadran al gramo en las tiendas 1 y 2, según lo registrado." });
    const named = normalizeShops([
      { id: 1, name: "Delicias" },
      { id: 2, name: "Actur" },
      { id: 3, name: "Centro" },
    ]);
    expect(dayVerdict(build(onlyTotal, false, named), "").text).toBe("Los kilos cuadran al gramo en Delicias y Actur, según lo registrado.");
  });

  it("names the difference and where it is", () => {
    const sold = build({ sales: [sale(1, A, 1_000, 2, 0.66), sale(2, A, 950, 1, 0.33), sale(3, B, 250, 1, 0.4)] });
    expect(dayVerdict(sold, "")).toEqual({
      tone: "warn",
      text: "Las ventas no cuadran en la Tienda 2: no coinciden 0,450 kg. Las tiendas 1 y 3 cuadran al gramo, según lo registrado.",
    });
    const money = build({ payments: (complete.payments ?? []).map((p) => (p.shop_id === 1 ? { ...p, total: 1.5 } : p)) });
    expect(dayVerdict(money, "").text).toContain("Los cobros no coinciden con las ventas en la Tienda 1: 0,50 € de diferencia.");
  });

  it("waits for a shop that has not sold yet today, without calling it a problem", () => {
    const morning: Partial<DayCloseRaw> = { ...onlyTotal, days: [], transfer_records: [], received_records: [], stock: complete.stock?.filter((s) => s.shop_id !== 3) };
    expect(dayVerdict(build(morning, true), "10:15")).toEqual({
      tone: "ok",
      text: "Las tiendas 1 y 2 cuadran al gramo, según lo registrado. La 3 todavía no ha vendido nada. Datos hasta las 10:15.",
    });
    const early = build({ sales: [], daily: [], payments: [], received_records: [], stock: [stock(1, A, { opening_grams: 100, closing_grams: 100 })] }, true);
    expect(dayVerdict(early, "08:40")).toEqual({ tone: "none", text: "Todavía no hay ventas hoy. Datos hasta las 08:40." });
  });

  it("has nothing to add up on a closed day without movements, and says why it was closed", () => {
    const quiet: Partial<DayCloseRaw> = { sales: [], daily: [], payments: [], received_records: [], stock: [stock(1, A, { opening_grams: 100, closing_grams: 100 })], closures: ["Navidad"] };
    expect(isQuietClosedDay(build(quiet))).toBe(true);
    expect(dayVerdict(build(quiet), "")).toEqual({ tone: "none", text: "Cerrado por Navidad. No hay nada que cuadrar." });
    // A delivery on a holiday is checked like any other.
    expect(isQuietClosedDay(build({ ...quiet, received_records: [{ shop_id: 1, product_id: A, grams: 500 }] }))).toBe(false);
  });
});

describe("the sums on slate", () => {
  it("are true in every state, a difference between the records included", () => {
    const states = [build(), build(onlyTotal), build({ sales: [sale(1, A, 1_000, 2, 0.66), sale(2, A, 950, 1, 0.33), sale(3, B, 250, 1, 0.4)] }), build({ payments: [{ shop_id: 1, payment_method: "cash", tickets: 1, total: 1.5 }] })];
    for (const view of states) {
      expect(daySums(view)).toHaveLength(2);
      for (const sum of daySums(view)) addsUp(sum);
    }
  });

  it("say which shops they cover, and count the money of a shop that gave only its total", () => {
    const [kilos, euros] = daySums(build(onlyTotal));
    expect(kilos.terms.map((t) => `${t.sign}${t.label} ${t.value}`)).toEqual(["Había en 1 y 2 5,900", "+Entró –", "+Traspasos 2,000", "−Vendido 1,500", "−Merma 0,300"]);
    expect(euros.terms.map((t) => `${t.sign}${t.label} ${t.value}`)).toEqual(["Efectivo en 1 y 2 2,00", "+Tarjeta 1,00", "+Bizum –", "+Balanza de la 3 6,00"]);
    expect(euros.result).toEqual({ label: "Ventas", value: "9,00", unit: "€" });
    expect(daySums(build())[0].terms.map((t) => t.label)).toEqual(["Había al abrir", "Entró", "Vendido", "Merma"]);
  });

  it("call a shop by its name, also one that starts like «Las 3»", () => {
    const onlyLasFuentes = build({ ...without(1, 2, 3), days: [typedTotal(3, DAY, 6)] }, false, NAMED);
    // With no ticket anywhere the money is by shop, and the result names those without any.
    expect(daySums(onlyLasFuentes).at(-1)?.terms.map((t) => `${t.label} ${t.value}`)).toEqual(["Delicias s/d", "San José s/d", "Las Fuentes 6,00"]);
    expect(daySums(onlyLasFuentes).at(-1)?.result.label).toBe("Ventas, sin Delicias y San José");
    expect([build(), build(onlyTotal), build(without(1, 2), false, NAMED)].map((view) => scopeLabel(view).long)).toEqual(["Las 3 tiendas", "Tiendas 1 y 2", "Las Fuentes"]);
    // Nobody has tickets or a margin: each shop says so, and the label names none.
    expect(dayShopTable(onlyLasFuentes)[1].rows.map((r) => r.label.replaceAll("\u00a0", " "))).toEqual(["Efectivo", "Tarjeta", "Bizum", "Balanza", "Ventas", "Margen", "Margen, %", "Tickets"]);
  });

  it("leaves out what nobody can work out", () => {
    const nothing = build({ sales: [], daily: [], payments: [], received_records: [], currency: { shops: [1, 2, 3].map((shop_id) => ({ shop_id, gap_before: null, gap_on_day: true })), since: [1, 2, 3].map((shop_id) => ({ shop_id, product_id: shop_id === 3 ? B : A, day: "2027-01-01" })) } });
    expect(daySums(nothing)).toEqual([]);
    const cells = dayShopTable(nothing).flatMap((g) => g.rows.filter((r) => ["Vendido", "Queda", "Ventas", "Margen", "Tickets"].includes(r.label)).flatMap((r) => [...r.cells, r.total]));
    expect(new Set(cells)).toEqual(new Set(["s/d"]));
  });
});

describe("by shop and by product", () => {
  it("shows the unknown as s/d and what did not happen as a dash, never as 0", () => {
    const [kilos, euros] = dayShopTable(build(onlyTotal));
    const row = (rows: typeof kilos.rows, label: string) => rows.find((r) => r.label === label);
    expect(kilos.totalHead).toBe("1 y 2");
    expect(row(kilos.rows, "Vendido")).toMatchObject({ cells: ["1,000", "0,500", "s/d"], total: "1,500" });
    expect(row(kilos.rows, "Queda")).toMatchObject({ cells: ["5,700", "0,400", "s/d"], total: "6,100" });
    expect(row(kilos.rows, "Traspasos")).toMatchObject({ cells: ["+2,000", "–", "−2,000"], total: "+2,000" });
    expect(euros.totalHead).toBe("Las 3");
    expect(row(euros.rows, "Ventas")).toMatchObject({ cells: ["2,00", "1,00", "6,00"], total: "9,00" });
    expect(row(euros.rows, "Tickets (1 y 2)")).toMatchObject({ cells: ["1", "1", "s/d"], total: "2" });
  });

  it("adds every ledger column up to the figure on slate", () => {
    for (const view of [build(), build(onlyTotal)]) {
      const ledger = buildLedger(view, view.products, "all", false);
      const sums = daySums(view);
      expect(ledger.totals.closing).toBe(sums[0].result.value);
      expect(ledger.totals.sold).toBe(sums[0].terms.find((t) => t.label === "Vendido")?.value);
      const rows = ledger.sections.flatMap((s) => s.rows);
      for (const column of ["opening", "received", "sold", "waste", "closing", "revenue"] as const) {
        expect(rows.reduce((acc, r) => acc + amount(r.cells[column] ?? ""), 0), column).toBeCloseTo(amount(ledger.totals[column] ?? ""), 6);
      }
      // Transfers get a column only where the row needs them to add up.
      expect(ledger.columns.includes("transfers")).toBe(sums[0].terms.some((t) => t.label === "Traspasos"));
    }
    expect(buildLedger(build(onlyTotal), build(onlyTotal).products, "all", false).totals["shop:2"]).toBe("s/d");
  });

  it("groups by category in the shop's order, and sorts as one list", () => {
    const view = build();
    expect(buildLedger(view, view.products, "all", false).sections.map((s) => s.category)).toEqual(["Fruta", "Hortaliza"]);
    const sorted = buildLedger(view, sortProducts(view.products, "all", "closing", "asc"), "all", true);
    expect(sorted.sections).toHaveLength(1);
    expect(sorted.sections[0].rows.map((r) => r.cells.closing)).toEqual(["3,750", "4,100"]);
  });

  it("opens a product into its own sum, with its margin", () => {
    const view = build();
    const lemon = view.products.find((p) => p.id === A);
    if (!lemon) throw new Error("no lemon");
    const sum = productSum(view, lemon, "all");
    addsUp({ terms: sum.terms, result: { label: "Queda", value: sum.closing, unit: "kg" } });
    expect(sum.margin).toBe("0,99");
    const [kilos, money] = productShopTable(view, lemon);
    expect(kilos.rows.at(-1)).toMatchObject({ label: "Queda", cells: ["3,700", "0,400", "0,000"], total: "4,100" });
    expect(money.rows.find((r) => r.label === "Margen")).toMatchObject({ cells: ["0,66", "0,33", "–"], total: "0,99" });
    // The download carries it too.
    expect(tableTotals(view, view.products, NO_FILTER).figures.marginCents).toBe(view.summary.total.marginCents);
  });
});

describe("the small print", () => {
  it("names late tickets and their shop, and never claims a second record for money", () => {
    const text = smallPrint(build({ late_sales: [{ shop_id: 2, tickets: 3, total: 41.2, later_day_tickets: 1 }] })).join(" ");
    expect(text).toContain("Incluye 3 tickets de la Tienda 2 (41,20 €) que llegaron después de las 21:30: el mensaje de cierre no los incluía.");
    expect(text).toContain("La merma no tiene otro registro y no se ha contado el género.");
  });
});

describe("changes since the close was read", () => {
  const seen = (over: Partial<DayCloseRaw>, at: string) => seenOf(build(over), new Date(at));

  it("remembers what is seen in the evening or later, not during the day", () => {
    expect(isCloseSeen(DAY, "2027-02-01T20:58:00+01:00")).toBe(true);
    expect(isCloseSeen(DAY, "2027-02-02T09:00:00+01:00")).toBe(true);
    expect(isCloseSeen(DAY, "2027-02-01T13:42:00+01:00")).toBe(false);
  });

  it("says what arrived, from where and how much; nothing when nothing did", () => {
    const before = seen({}, "2027-02-01T20:58:00+01:00");
    const more = (complete.daily ?? []).map((d) => (d.shop_id === 1 ? { ...d, tickets: 3, revenue: 12 } : d));
    const now = seen({ daily: more, sales: [sale(1, A, 9_000, 12, 1), sale(2, A, 500, 1, 0.33), sale(3, B, 250, 1, 0.4)] }, "2027-02-01T22:10:00+01:00");
    expect(changeSentence(before, now)).toBe("Ha cambiado desde las 20:58: han llegado 2 ventas de la Tienda 1 (8,000 kg, 10,00 €).");
    expect(changeSentence(before, { ...now, at: "2027-02-02T08:00:00.000Z" })).toContain("desde el lunes 1 de febrero a las 20:58");
    expect(changeSentence(before, before)).toBeNull();
    expect(changeSentence(null, now)).toBeNull();
  });
});

describe("the screen", () => {
  const html = (view: DayCloseView, today = DAY) =>
    renderToStaticMarkup(createElement(DayCloseScreen, { view, today, defaultDay: today, now: new Date("2027-02-01T20:58:00+01:00"), problem: null, buying: { href: "/admin/compra", label: "Ver la compra de mañana" }, links: { buying: "/admin/compra" } }));

  it("titles the day, with the year only when it is another one", () => {
    expect(dayCloseTitle("2027-02-01", "2027-02-03")).toBe("Cierre del lunes 1 de febrero");
    expect(dayCloseTitle("2026-12-28", "2027-01-02")).toBe("Cierre del lunes 28 de diciembre de 2026");
    // Both clock changes.
    expect(dayCloseTitle("2027-03-28", "2027-03-28")).toBe("Cierre del domingo 28 de marzo");
    expect(dayCloseTitle("2027-10-31", "2027-10-31")).toBe("Cierre del domingo 31 de octubre");
  });

  it("never prints cents as checked, an internal word or a zero for what is unknown", () => {
    const page = html(build(onlyTotal));
    for (const word of ["céntimo", "Shop", "Tique", "tique", "null", "NaN"]) expect(page).not.toContain(word);
    expect(page).toContain("s/d");
  });

  it("shows only the title, the reason and the keys on a closed day", () => {
    const page = html(build({ sales: [], daily: [], payments: [], received_records: [], stock: [stock(1, A, { opening_grams: 100, closing_grams: 100 })], closures: ["Año Nuevo"] }));
    expect(page).toContain("Cerrado por Año Nuevo. No hay nada que cuadrar.");
    expect(page).not.toContain("Por producto");
    expect(page).toContain("Día anterior");
  });

  it("offers the day after only when there is one", () => {
    expect(html(build())).not.toContain("Día siguiente");
    expect(html(build(), "2027-02-03")).toContain("Día siguiente: martes 2 de febrero");
  });
});
