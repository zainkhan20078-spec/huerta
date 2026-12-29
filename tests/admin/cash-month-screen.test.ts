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

it("adds up the days that fit only where there are any", () => {
  const says = (days: number) => {
    const row = { day: "2026-12-01", state: "short" as const, takings: 100, words: { text: "Faltan 7,40 €", amber: true }, counted: 100, left: 100, taken: 0 };
    const sums = { over: { days: 0, cents: 0 }, short: { days: 1, cents: -740 }, fit: { days, cents: 0 }, difference: -740, takenAtClose: 0, duringDay: 0, forOwner: 0 };
    const page = renderToStaticMarkup(createElement(CashMonthScreen, { month: "2026-12", thisMonth: "2026-12", shop: SHOPS[0], shops: SHOPS, figures: { rows: [row], head: [], sums }, days: [] }));
    return /En (?:los|el)[^<]*cuadran?/.exec(page)?.[0] ?? null;
  };
  expect([0, 1, 2].map(says)).toEqual([null, "En el día que cuadra", "En los 2 que cuadran"]);
});
