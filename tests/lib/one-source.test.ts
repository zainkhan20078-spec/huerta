import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

/**
 * Two questions have one answer each, given by the database: is this stock current (private.stock_basis,
 * behind till_snapshot, product_stock and stock_currency), and what is known of a shop's day (shop_day_sales
 * and product_day_sales). A screen that adds up the ledger or the tickets itself shows stock nobody can
 * know, or 0 € for a shop nobody recorded.
 *
 * These files still read what was there before. Whoever moves one takes it off this list; a new file must
 * not join it.
 */

const SOURCES: Readonly<Record<string, RegExp>> = {
  "the recorded stock": /\bstockGrams\(|v_shop_live_inventory|"stock_history"/,
  "the old sales functions": /"(daily_shop_sales|daily_costed_sales|report_sales_by_product_shop)"|v_daily_shop_sales/,
};

const STILL: Readonly<Record<string, readonly string[]>> = {
  "the recorded stock": [
    // They show it as stock whatever the shop's till does: shownStockOf() and product_stock() take its place.
    "src/components/pos/ProductGrid.tsx",
    "src/components/pos/StockHub.tsx",
    "src/components/pos/StockTable.tsx",
    "src/lib/notifications/transfer.ts",
    // They leave out what is not known, with src/lib/stock-currency.ts.
    "src/lib/forecast/data.ts",
    "src/lib/reports/nightly-data.ts",
    // It only puts products in order.
    "src/components/pos/sale-tabs.ts",
    // Where it comes from.
    "src/lib/pos/catalog.ts",
  ],
  "the old sales functions": ["src/lib/admin/dashboard-data.ts", "src/lib/reports/nightly-data.ts"],
};

/** The file without its comments: a word in one reads nothing. */
const code = (file: string) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const files = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith("database.types.ts"))
  .map((file) => path.posix.join("src", file.replaceAll("\\", "/")));

it.each(Object.entries(SOURCES))("%s is read only where this list says", (source, pattern) => {
  expect(files.filter((file) => pattern.test(code(file))).sort()).toEqual([...STILL[source]].sort());
});
