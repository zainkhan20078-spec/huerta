import { describe, expect, it } from "vitest";
import { buildDayClose } from "@/lib/day-close/build";
import { dayCloseCsv } from "@/lib/day-close/csv";
import { reviewItems } from "@/lib/day-close/review";
import { NO_FILTER } from "@/lib/day-close/view";
import { dayVerdict } from "@/lib/day-close/words";
import { normalizeShops } from "@/lib/shops";
import { A, raw, stock, typedTotal } from "../support/day-close-view";

describe("lines kept on a day that stays a total (DECISIONS 96)", () => {
  it("the stock fell by them and the day has no sales by product: nothing is out of balance", () => {
    const day = buildDayClose(
      "2027-02-01",
      normalizeShops([{ id: 1, name: "Delicias" }]),
      raw({ days: [typedTotal(1, "2027-02-01", 30)], sales: [], daily: [], payments: [], stock: [stock(1, A, { opening_grams: 5_000, sold_grams: 1_000, closing_grams: 4_000 })] }),
    );
    expect(day.products.flatMap((p) => p.gaps)).toEqual([]);
    expect(day.products.flatMap((p) => p.shops.map((f) => f.difference))).toEqual(day.shops.map(() => 0));
    expect(reviewItems(day).filter((i) => i.kind === "difference")).toEqual([]);
    expect(day.checks.verdict).not.toBe("unbalanced");
    expect(JSON.stringify(dayVerdict(day, "21:00"))).not.toMatch(/no cuadran|no coinciden/);
    // The download says nothing sold and no difference of that shop: not known, never 0.
    const [head, lemon] = dayCloseCsv(day, day.products, NO_FILTER).split(/\r?\n/).map((line) => line.split(";"));
    const cell = (name: string) => lemon[head.findIndex((h) => h.replace(/"/g, "").endsWith(name))];
    expect([cell("Delicias · Vendido"), cell("Delicias · Diferencia")]).toEqual(["", ""]);
  });
});
