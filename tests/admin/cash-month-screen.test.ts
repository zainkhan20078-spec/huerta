import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CashMonthScreen } from "@/components/admin/cash/CashMonthScreen";
import { cashMonth } from "@/lib/admin/cash-month";

const SHOPS = [1, 2, 3].map((id) => ({ id, name: `Tienda ${id}` }));

/** The chosen one once was white on white: two backgrounds in one class list, and the white one won. */
it.each(SHOPS)("shows $name as chosen: ink behind, white on it, and no other background", (shop) => {
  const page = renderToStaticMarkup(createElement(CashMonthScreen, { month: "2026-12", thisMonth: "2026-12", shop, shops: SHOPS, figures: cashMonth([], new Map(), "2026-12-28"), days: [] }));
  const links = [...page.matchAll(/<a[^>]*>Tienda \d<\/a>/g)].map((m) => ({
    name: m[0].replace(/<[^>]*>/g, ""),
    current: m[0].includes('aria-current="page"'),
    backgrounds: (/class="([^"]*)"/.exec(m[0])?.[1] ?? "").split(" ").filter((c) => /^bg-[a-z]+!?$/.test(c)),
    white: / text-white[ "!]/.test(m[0]),
  }));
  expect(links).toEqual(SHOPS.map(({ id, name }) => ({ name, current: id === shop.id, backgrounds: [id === shop.id ? "bg-ink" : "bg-surface"], white: id === shop.id })));
});
