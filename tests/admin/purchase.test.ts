import { describe, expect, it } from "vitest";
import { purchaseCsv } from "@/lib/purchase/csv";
import { parsePurchaseDay, purchaseDays, skippedToSentence } from "@/lib/purchase/day";
import { reasonText, relativeDay } from "@/lib/purchase/reasons";
import { outOfStockDays, type StockHistory } from "@/lib/purchase/stock-outs";
import type { PurchaseRow } from "@/lib/purchase/types";
import { purchaseGroups, type PurchaseList } from "@/lib/purchase/view";

const row = (over: Partial<PurchaseRow>): PurchaseRow => ({
  source: "sales",
  id: over.name ?? "x",
  name: "Uva Blanca",
  category: "Fruta",
  unit: "g",
  crates: 3,
  needed: 12_000,
  crateSize: 5_000,
  usualCrates: 4,
  usualSource: "configured",
  deltaCrates: -1,
  usualPart: 0,
  stock: 2_500,
  stillToSell: 0,
  stockByShop: [2_500, 0, 0],
  knownStock: over.stock ?? 2_500,
  stockShown: "full",
  sold: 70_000,
  openDays: 7,
  average: 10_000,
  weekdayFactor: 1,
  fiestaMultiplier: 1,
  fiestaName: null,
  expected: 10_000,
  safetyBuffer: 1.1,
  buffered: 14_500,
  reasons: [],
  warnings: [],
  doubt: null,
  outOfStockDays: 0,
  unpublishedCrates: 0,
  alert: "none",
  bigChange: false,
  fiestaDate: null,
  reason: "",
  magnitude: 1,
  ...over,
});

describe("reasons in plain Spanish", () => {
  const today = "2026-12-28";

  it("says whether the weekday sells more or less", () => {
    expect(reasonText({ kind: "weekday", weekday: 6, trend: "busy" }, "2027-01-02", today)).toBe("Sábado: se vende más");
    expect(reasonText({ kind: "weekday", weekday: 2, trend: "slow" }, "2026-12-29", today)).toBe("Martes: se vende menos");
  });

  it("counts the days to a fiesta from today", () => {
    const fiesta = { kind: "fiesta", eventName: "Nochevieja", daysUntil: 2, shopsClosed: false, trend: "busy" } as const;
    expect(reasonText(fiesta, "2026-12-29", today)).toBe("Nochevieja en 3 días (jue 31)");
    expect(relativeDay("2026-12-29", today)).toBe("mañana");
    expect(reasonText({ ...fiesta, daysUntil: 0 }, today, today)).toBe("Nochevieja hoy");
  });

  it("keeps stock and no-sales reasons short", () => {
    expect(reasonText({ kind: "stock", crates: 1 }, today, today)).toBe("Queda 1 caja en stock");
    expect(reasonText({ kind: "stock", crates: 14 }, today, today)).toBe("Quedan 14 cajas en stock");
    expect(reasonText({ kind: "no_sales" }, today, today)).toBe("Sin ventas en 7 días");
  });
});

describe("?dia= of the buying screen", () => {
  it("is the default day without one and only from today to five days ahead", () => {
    expect(purchaseDays("2026-12-28")).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(parsePurchaseDay(undefined, "2026-12-28")).toEqual({ day: "2026-12-29", problem: null });
    expect(parsePurchaseDay("2027-01-02", "2026-12-28").day).toBe("2027-01-02");
    for (const bad of ["2027-01-03", "2026-12-27", "mañana"]) {
      expect(parsePurchaseDay(bad, "2026-12-28")).toEqual({ day: "2026-12-29", problem: expect.any(String) });
    }
  });
});

/** LMO.md: the day Compra opens on passes over the days on which no shop opens, and says so. */
describe("a list that opens past tomorrow", () => {
  it("says that no shop opens tomorrow, and which day it is for", () => {
    expect(skippedToSentence("2027-01-02", "2026-12-31")).toBe("Mañana no abre ninguna tienda: esta compra es para el sábado 2.");
    expect(skippedToSentence("2026-12-29", "2026-12-28")).toBeNull();
    expect(skippedToSentence("2026-12-28", "2026-12-28")).toBeNull();
  });
});

describe("days without stock", () => {
  const P = "p";
  const window = { from: "2027-02-01", countFrom: "2027-02-08", countTo: "2027-02-14", closed: new Set(["2027-02-10"]) };
  const day = (shop_id: number, d: string, net_grams: number, sold_grams = 0) => ({ shop_id, product_id: P, day: d, net_grams, sold_grams });
  const history = (over: Partial<StockHistory>): StockHistory => ({ current: [], opening: [], days: [], unpublished: [], ...over });

  it("counts the days a shop that sells it ended with 99 g or less, not closed days", () => {
    const h = history({
      opening: [{ shop_id: 1, product_id: P, grams: 5_000 }],
      days: [day(1, "2027-02-08", -4_901, 4_901), day(1, "2027-02-12", 5_000)],
    });
    // Empty (99 g) from the 8th to the 11th, less the closed 10th: 8, 9, 11.
    expect(outOfStockDays(h, window).get(P)).toBe(3);
  });

  it("says nothing of a day on which the record is below zero by more than a kilo: the shop had goods nobody had written down", () => {
    // It sold 26 kg of a delivery published only later. Out of stock it was not.
    const h = history({ days: [day(1, "2027-02-08", -26_000, 26_000), day(1, "2027-02-12", 30_000)] });
    // From the 12th there are 4 kg; before it nobody knows.
    expect(outOfStockDays(h, window).size).toBe(0);
    // A record a little short of what was sold is a shelf that ran out.
    expect(outOfStockDays(history({ days: [day(1, "2027-02-09", -1_000, 1_000)] }), window).get(P)).toBe(6);
  });

  it("does not call the shelf empty from a restart until something arrives: the zero is the restart's", () => {
    // Restarted on the 9th from below zero; 10 kg arrive on the 12th and are sold on the 13th.
    const h = history({ opening: [{ shop_id: 1, product_id: P, grams: -3_000 }], days: [day(1, "2027-02-09", 3_000, 2_000), day(1, "2027-02-12", 10_000), day(1, "2027-02-13", -10_000, 10_000)] });
    const restartedOn = (shop: number) => (shop === 1 ? "2027-02-09" : null);
    // Only the 13th and 14th: it ran out after the delivery.
    expect(outOfStockDays(h, { ...window, restartedOn }).get(P)).toBe(2);
  });

  it("does not count a shop that never sold it, nor one that kept stock", () => {
    const h = history({
      opening: [{ shop_id: 2, product_id: P, grams: 0 }],
      days: [day(1, "2027-02-01", 10_000), day(1, "2027-02-09", -1_000, 1_000), day(3, "2027-02-01", 100), day(3, "2027-02-09", -200, 200)],
    });
    // Shop 3 went below zero on the 9th (9th, 11th to 14th); shop 1 kept stock; shop 2 never sold it.
    expect(outOfStockDays(h, window).get(P)).toBe(5);
    expect(outOfStockDays(history({ opening: h.opening }), window).size).toBe(0);
  });
});

describe("buying list", () => {
  const rows = [
    row({ name: "Acelga", category: "Verdura", crates: 0, magnitude: 5, stock: 900 }),
    row({ name: "Kiwi", crates: 2, magnitude: 1, stock: 100 }),
    row({ name: "Limón", crates: 9, magnitude: 5, stock: 500 }),
  ];
  const names = (list: readonly PurchaseRow[]) => list.map((r) => r.name);

  const shown = (list: PurchaseList, query = "", of: readonly PurchaseRow[] = rows) => purchaseGroups(of, { list, query }).map((g) => names(g.rows));

  it("puts the biggest change of each category first, then the most crates, then the name", () => {
    expect(shown("all")).toEqual([["Limón", "Kiwi"], ["Acelga"]]);
    const ties = [row({ name: "Pera", crates: 1 }), row({ name: "Melón", crates: 4 }), row({ name: "Caqui", crates: 1 })];
    expect(shown("all", "", ties)).toEqual([["Melón", "Caqui", "Pera"]]);
  });

  it("finds by text without accents, by category and what has to be bought", () => {
    expect(shown("all", "limon")).toEqual([["Limón"]]);
    expect(shown("all", "verdu")).toEqual([["Acelga"]]);
    expect(shown("order", "", rows.map((r) => ({ ...r, usualCrates: null })))).toEqual([["Limón", "Kiwi"]]);
  });

  it("writes a CSV with the same protections as the day close", () => {
    const csv = purchaseCsv([row({ name: "=2+2", warnings: ["@x"] })]);
    expect(csv.startsWith('\uFEFF"Producto";')).toBe(true);
    const line = csv.split("\r\n")[1];
    expect(line.startsWith(`"'=2+2";"Fruta";"kg";3;12,000;5,000;4;-1;2,500;0,000;0,000;70,000;7;10,000;1,00;1,00;"";10,000;"Ventas de los últimos 7 días";"";"'@x"`)).toBe(true);
  });
});
