import { expect, it } from "vitest";
import { cashMonth } from "@/lib/admin/cash-month";
import { CashDaysSchema } from "@/lib/closing/types";
import { addDays, weekdayOf } from "@/lib/time";

/** G.md, acceptance 20: an invented December of Shop 3, open Monday to Saturday, closed 8 and 25. */
const DIFFERENCES: Record<number, number> = { 1: 5.1, 2: 3, 3: -7.4, 4: -9.1, 5: -6, 7: 0 };
const days = Array.from({ length: 28 }, (_, i) => {
  const day = addDays("2026-12-01", i);
  const n = i + 1;
  const closed = weekdayOf(day) === 0 || n === 8 || n === 25;
  const base = { day, opening: closed ? "closed" : "open", closed, withdrawn: n === 19 ? 200 : 0, counts: [], movements: [] };
  if (closed || n === 10 || n === 16) return { ...base, status: "none", cash_in: 0, cash_out: 0 };
  const unknown = n === 11 || n === 17;
  const difference = unknown ? null : (DIFFERENCES[n] ?? -0.35);
  return {
    ...base,
    status: difference === null ? "unknown" : Math.abs(difference) <= 1 ? "ok" : difference < 0 ? "short" : "over",
    missing: unknown ? ["previous_count"] : [],
    previous_day: null, opening_float: 100, takings: 500, takings_from: "scale", card_total: 0, bizum_total: 0, cash_in: 0, cash_out: 0,
    expected: difference === null ? null : 250, counted: n === 28 ? 290.85 : 250, difference, float_left: 100, after_count: null,
    without_bizum: null, unsent_sales: 0, counted_at: `${day}T20:00:00Z`, count_id: crypto.randomUUID(), versions: 1,
  };
});
const month = cashMonth(CashDaysSchema.parse(days), new Map([["2026-12-16", 498.75]]), "2026-12-28");
const plain = (s: string) => s.replace(/\s/g, " ");

it("heads the month with what was counted and what was not", () => {
  expect(month.head).toEqual(["20 de 22 días contados.", "Sin contar: jueves 10 y miércoles 16.", "2 días sin comprobar."]);
  expect(month.rows).toHaveLength(22);
});

it("adds up what was over, what was missing, what fitted and what was taken out", () => {
  expect(month.sums).toEqual({
    over: { days: 2, cents: 810 }, short: { days: 3, cents: -2250 }, fit: { days: 13, cents: -420 },
    difference: -1860, takenAtClose: 304_085, duringDay: 20_000, forOwner: 324_085,
  });
});

it("shows each day, the newest first; an uncounted day has no figure that reads as 0", () => {
  expect(month.rows[0]).toMatchObject({ day: "2026-12-28", takings: 50_000, counted: 29_085, left: 10_000, taken: 19_085 });
  expect(plain(month.rows[0].words.text)).toBe("Cuadra, −0,35");
  expect(month.rows.find((r) => r.day === "2026-12-16")).toEqual({ day: "2026-12-16", state: "uncounted", takings: 49_875, words: { text: "Sin contar", amber: false }, counted: null, left: null, taken: null });
  expect(month.rows.find((r) => r.day === "2026-12-10")?.takings).toBeNull();
  expect(month.rows.find((r) => r.day === "2026-12-11")?.words).toEqual({ text: "Sin comprobar", amber: false });
  expect(month.rows.find((r) => r.day === "2026-12-01")?.words.amber).toBe(true);
  expect(month.rows.find((r) => r.day === "2026-12-02")?.words.amber).toBe(false);
});

it("with the opening days not said it cannot tell which are missing; the Bizum is said apart; today is not yet «sin contar»", () => {
  const unset = CashDaysSchema.parse(days.map((d) => ({ ...d, opening: "unset" })));
  expect(cashMonth(unset, new Map(), "2026-12-28").head[0]).toBe("20 días contados.");
  const bizum = CashDaysSchema.parse(days.map((d) => (d.day === "2026-12-28" ? { ...d, status: "unknown", missing: ["bizum"], difference: null, expected: null } : d)));
  expect(cashMonth(bizum, new Map(), "2026-12-28").head).toContain("1 día sin el Bizum.");
  expect(cashMonth(CashDaysSchema.parse(days), new Map(), "2026-12-16").rows.some((r) => r.day === "2026-12-16")).toBe(false);
});
