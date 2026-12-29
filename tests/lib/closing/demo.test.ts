import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { cashStep } from "@/components/pos/closing/cash/step";
import { scaleSalesStep } from "@/components/pos/closing/scale-sales/step";
import { cashSum, countPieces } from "@/lib/closing/cash";
import { nextStep, type ScaleDraft } from "@/lib/closing/scale-sales";
import { CashResultSchema, type ClosingInfo } from "@/lib/closing/types";
import { CASH_COLUMNS, cashDay } from "@/lib/public-demo/cash-day";
import { SCALE_COLUMNS, scaleDay } from "@/lib/public-demo/scale-day";
import { addDays } from "@/lib/time";
import { createTestDb, value } from "../../sql/helpers";
import { back, MONDAY, scaleInfo } from "../../support/scale-world";

/** The public demo's examples and rows. Invented figures. */

const info = scaleInfo([{ day: back(2), scales: [{ total: 612.4 }] }]) as ClosingInfo;
const context = { info, day: info.days[1], actor: "staff" as const, current: true };

describe("«Poner un ejemplo»", () => {
  it("gives an ordinary day of that shop, never two days in one", () => {
    const draft = scaleSalesStep!.demoDraft!(context) as ScaleDraft;
    const cents = draft.scales[0].text.split("+").reduce((sum, part) => sum + Math.round(Number(part.replace(",", ".")) * 100), 0);
    // 612,40 the last time it was typed.
    expect(cents).toBe(56_953);
    const next = nextStep({ ...draft, confirmed: true }, info, MONDAY);
    expect(next.kind === "ask" && next.ask.id).toBe("cleared");
  });

  it("counts a drawer that lacks 7,40", () => {
    const day = { ...info.days[1], booking: { id: "b", day_from: MONDAY, day_to: MONDAY, has_products: false, made_at: `${MONDAY}T20:00:00Z`, takings: 592.4, earlier: [], scales: [] } };
    const draft = cashStep!.demoDraft!({ ...context, day }) as { pieces: Record<string, string>; card: string; bizum: string; opening?: string };
    const figures = { opening_float: 100, card_total: Number(draft.card.replace(",", ".")), bizum_total: 24, counted: countPieces(draft.pieces)! / 100 };
    expect(cashSum(figures, { day })).toMatchObject({ status: "short", difference: -7.4 });
  });
});

describe("the demo's rows load and add up", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await createTestDb({ clock: true });
  });
  afterAll(() => db.close());

  const load = async (columns: Record<string, string>, rows: Record<string, unknown[][]>) => {
    for (const [table, list] of Object.entries(rows)) {
      for (const row of list) await db.query(`insert into public.${table} (${columns[table]}) values (${row.map((_, i) => `$${i + 1}`).join(", ")})`, row);
    }
  };

  it("a month of one scale shop: every evening counted, short now and then, never by more than 12 €", async () => {
    let short = 0;
    for (let n = 0; n < 30; n += 1) {
      const day = addDays("2026-11-01", n);
      await load(SCALE_COLUMNS, scaleDay({ shop: 3, day, takings: 59_240, at: `${day}T19:50:00Z` }));
      await load(CASH_COLUMNS, cashDay({ shop: 3, day, takings: 59_240, card: 31_015, bizum: 2_400, noon: `${day}T11:10:00Z`, evening: `${day}T20:00:00Z` }));
      const result = CashResultSchema.parse(await value(db, "private.cash_result(3::smallint, $1::date)", [day]));
      if (result.status === "none") throw new Error(day);
      expect([day, result.missing, result.difference! >= -12 && result.difference! <= 3]).toEqual([day, [], true]);
      if (result.status === "short") short += 1;
    }
    expect(short).toBe(10);
  });

  it("Tienda 2 is left uncounted on two days of a month", () => {
    const counted = Array.from({ length: 30 }, (_, n) => addDays("2026-11-01", n)).filter((day) => cashDay({ shop: 2, day, takings: 1, card: 0, bizum: 0, noon: day, evening: day }).cash_counts.length === 0);
    expect(counted).toHaveLength(2);
  });
});
