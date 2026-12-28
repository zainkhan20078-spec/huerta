import { describe, expect, it } from "vitest";
import { tillPartDays, type TillChange } from "@/lib/till-days";

/** Days with tickets that are not whole: the till was switched while the shop was selling. */

const DAY = "2027-02-10";
/** "off 12:00", "on 2027-07-10 09:30": the change of a shop's till at a Madrid time. */
const change = (text: string, shop_id = 3): TillChange => {
  const [what, ...when] = text.split(" ");
  const [day, time] = when.length === 2 ? when : [DAY, when[0]];
  return { shop_id, on: what === "on", at: new Date(`${day}T${time}:00${day >= "2027-03-28" && day < "2027-10-31" ? "+02:00" : "+01:00"}`).toISOString() };
};
const part = (...changes: string[]) => [...tillPartDays(changes.map((c) => change(c)), 3)];

describe("the days a till was switched halfway", () => {
  it.each([
    ["switched off at noon", ["off 12:00"], true],
    ["switched on at noon", ["on 12:00"], true],
    ["switched off after closing", ["off 21:45"], false],
    ["switched off as the door is shut", ["off 20:35"], false],
    ["switched on before anyone sells", ["on 05:30"], false],
    ["tried out for ten minutes", ["off 11:00", "on 11:10"], false],
    ["off for the afternoon", ["off 14:00", "on 19:00"], true],
    ["off for several short stretches that add up", ["off 10:00", "on 10:40", "off 17:00", "on 17:40"], true],
  ])("%s", (_label, changes, incomplete) => {
    expect(part(...changes)).toEqual(incomplete ? [DAY] : []);
  });

  it("are Madrid's days, in winter and in summer, and each shop's own", () => {
    expect(part("off 2027-02-10 12:00", "on 2027-07-10 09:30")).toEqual(["2027-02-10", "2027-07-10"]);
    // 23:30 in Zaragoza, in summer already closed; 21:30 UTC of the same day.
    expect(part("off 2027-07-10 23:30")).toEqual([]);
    expect([...tillPartDays([change("off 12:00", 1), change("off 21:40", 3)], 3)]).toEqual([]);
  });

  it("do not depend on the order the changes come in", () => {
    expect(part("on 19:00", "off 14:00")).toEqual([DAY]);
    expect(part("on 11:10", "off 11:00")).toEqual([]);
  });
});
