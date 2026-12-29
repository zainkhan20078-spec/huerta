import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { applyMarkup, offerSaves, trueCost } from "@/lib/money";
import { PACKAGED_GOODS, packagedPicture } from "@/lib/public-demo/packaged-goods";
import { keptOver, SHORT_GOODS, SHORT_SHOP, unitsAtStart, unitsTaken, weekOfTrade } from "@/lib/public-demo/unit-day";

it("no price is under its cost, no offer saves nothing, and none is sold under it", () => {
  for (const g of PACKAGED_GOODS) {
    const cost = trueCost(g.cost / 100, g.iva);
    expect([g.name, g.price / 100 > cost, applyMarkup(g.cost / 100, 0, g.iva) < g.price / 100]).toEqual([g.name, true, true]);
    if (g.offer) expect([g.name, offerSaves(g.price / 100, { units: g.offer.units, price: g.offer.price / 100 }), g.offer.price / 100 > g.offer.units * cost]).toEqual([g.name, true, true]);
  }
  expect(PACKAGED_GOODS.filter((g) => g.offer)).toHaveLength(1);
});

it("has a picture for every one of them", () => {
  for (const g of PACKAGED_GOODS) expect(existsSync(`public${packagedPicture(g.name)}`), g.name).toBe(true);
});

it("a week ends as it began, nothing goes below zero, and only one stays at or under its minimum", () => {
  // Saint Joseph's week, with a holiday in it.
  const week = weekOfTrade("2027-03-18", (day) => day === "2027-03-19" || day === "2027-03-21");
  expect(week).toEqual(["2027-03-15", "2027-03-16", "2027-03-17", "2027-03-18", "2027-03-20"]);
  for (const shop of [1, 2, 3]) {
    for (const g of PACKAGED_GOODS) {
      const taken = unitsTaken(week, shop, g);
      expect(taken).toHaveLength(g.cases * g.unitsPerCase);
      expect(unitsAtStart("2027-03-22", week, shop, g)).toBe(keptOver(shop, g));
      const lowest = keptOver(shop, g) + g.cases * g.unitsPerCase - taken.length;
      expect(lowest).toBeGreaterThanOrEqual(0);
      if (shop === SHORT_SHOP && g.name === SHORT_GOODS) expect(g.unitsPerCase - taken.filter((u) => u.day === week[0] && u.slot === 0).length).toBeLessThanOrEqual(g.minUnits);
      else expect(lowest).toBeGreaterThan(g.minUnits);
    }
  }
});
