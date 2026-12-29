import { describe, expect, it } from "vitest";
import { IVA_RATES } from "@/lib/contracts";
import { offerSaves, offerTotal, scaleAmountRange, toCents, trueCost } from "@/lib/money";
import { OFFER_CASES, TRUE_COST_CASES } from "../fixtures/money-cases";
import { rows, setupTestDb } from "./helpers";

/** The money of src/lib/money.ts and of the migrations is the same money. */

const db = setupTestDb();

describe("SQL and TypeScript", () => {
  it("get the same cost with IVA and recargo, in the agreed cases and in 3,000 others", async () => {
    const cases = [
      ...TRUE_COST_CASES,
      ...IVA_RATES.flatMap((iva) => Array.from({ length: 1000 }, (_, i) => ({ cost: Math.round(((i * 7919.37) % 9_999_999) + i) / 10_000, iva, expected: null }))),
    ];
    const got = await rows<{ cost: number }>(
      db(),
      "select private.true_cost(c, i::smallint)::float8 as cost from unnest($1::numeric[], $2::int[]) with ordinality as t (c, i, n) order by n",
      [cases.map((c) => c.cost), cases.map((c) => c.iva)],
    );
    cases.forEach((c, i) => {
      expect(got[i].cost, `${c.cost} at ${c.iva} %`).toBe(trueCost(c.cost, c.iva));
      if (c.expected !== null) expect(got[i].cost).toBe(c.expected);
    });
  });

  it("get the same total for units with and without an offer, never more than single units", async () => {
    const more = Array.from({ length: 2000 }, (_, i) => {
      const unitPrice = 0.05 + ((i * 37) % 1200) / 100;
      const units = 2 + (i % 9);
      // An offer is never dearer than N single units (products_offer_check).
      const offer = { units, price: Math.floor(units * unitPrice * 100 * (0.5 + ((i * 13) % 50) / 100)) / 100 };
      return { units: 1 + (i % 40), unitPrice: Math.round(unitPrice * 100) / 100, offer: offer.price > 0 ? offer : null, total: null };
    });
    const cases = [...OFFER_CASES, ...more];
    const got = await rows<{ total: number }>(
      db(),
      "select private.offer_total(u, p, ou, op)::float8 as total from unnest($1::int[], $2::numeric[], $3::int[], $4::numeric[]) with ordinality as t (u, p, ou, op, n) order by n",
      [cases.map((c) => c.units), cases.map((c) => c.unitPrice), cases.map((c) => c.offer?.units ?? null), cases.map((c) => c.offer?.price ?? null)],
    );
    cases.forEach((c, i) => {
      expect(got[i].total, JSON.stringify(c)).toBe(offerTotal(c.units, c.unitPrice, c.offer));
      if (c.total !== null) expect(got[i].total).toBe(c.total);
      expect(got[i].total).toBeLessThanOrEqual(offerTotal(c.units, c.unitPrice, null) + 1e-9);
    });
  });

  it("agree on what an offer saves, and on what units may have come to on a scale, amount by amount", async () => {
    const cases = Array.from({ length: 3000 }, (_, i) => {
      const unitPrice = (5 + ((i * 37) % 400)) / 100;
      const offer = i % 5 === 0 ? null : { units: 2 + (i % 7), price: Math.max(1, Math.floor((2 + (i % 7)) * unitPrice * (40 + ((i * 13) % 61)))) / 100 };
      return { units: 1 + (i % 25), unitPrice, offer, amount: ((i * 7919) % 12_000) / 100 };
    });
    const got = await rows<{ saves: boolean; total: number }>(
      db(),
      `select private.offer_saves(p, ou, op) as saves, private.scale_list_total(u, p, ou, op, a)::float8 as total
         from unnest($1::int[], $2::numeric[], $3::int[], $4::numeric[], $5::numeric[]) with ordinality as t (u, p, ou, op, a, n) order by n`,
      [cases.map((c) => c.units), cases.map((c) => c.unitPrice), cases.map((c) => c.offer?.units ?? null), cases.map((c) => c.offer?.price ?? null), cases.map((c) => c.amount)],
    );
    let inside = 0;
    cases.forEach((c, i) => {
      const { low, high } = scaleAmountRange(c.units, c.unitPrice, c.offer);
      const nearest = Math.min(Math.max(toCents(c.amount), toCents(low)), toCents(high)) / 100;
      expect([got[i].saves, got[i].total], JSON.stringify(c)).toEqual([c.offer !== null && offerSaves(c.unitPrice, c.offer), nearest]);
      if (nearest === c.amount) inside += 1;
    });
    expect(inside).toBeGreaterThan(20);
  });
});
