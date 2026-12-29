import { describe, expect, it } from "vitest";
import { differenceLine, verdict } from "@/lib/closing/cash-words";
import { opensOnPrices, pricesWaitingWords } from "@/lib/closing/prices";
import { byName, byShelfCode } from "@/lib/names";
import { savedSentence } from "@/lib/purchase/order-words";
import { sayWhen } from "@/lib/time";

/** Found by somebody who used the demo as staff do. */

describe("a time that may be of another day", () => {
  const at = "2026-12-28T20:40:00Z"; // Monday 21:40 in Zaragoza
  it.each([
    ["2026-12-28", "a las 21:40"],
    ["2026-12-29", "ayer a las 21:40"],
    ["2026-12-30", "el lunes a las 21:40"],
    ["2027-01-03", "el lunes a las 21:40"],
    ["2027-01-04", "el 28 de diciembre a las 21:40"],
  ])("seen on %s reads %s", (today, words) => {
    expect(sayWhen(at, today)).toBe(words);
  });
  it("goes by the shops' clock, across midnight and New Year", () => {
    // 23:30 UTC on 31 December is 00:30 on 1 January in Zaragoza.
    expect(sayWhen("2026-12-31T23:30:00Z", "2027-01-01")).toBe("a las 00:30");
    expect(sayWhen("2026-12-31T22:30:00Z", "2027-01-01")).toBe("ayer a las 23:30");
  });
  it("is what the order says of when it was saved", () => {
    expect(savedSentence(at, "2026-12-28")).toBe("Guardado a las 21:40.");
    expect(savedSentence(at, "2026-12-29")).toBe("Guardado ayer a las 21:40.");
    expect(savedSentence(null, "2026-12-29")).toBeNull();
  });
});

describe("lists of names", () => {
  it("are in Spanish order", () => {
    expect(["Uva", "Ñame", "Rábano", "Zanahoria", "Ají amarillo", "Ajo", "Nabo", "Remolacha", "apio"].sort(byName)).toEqual(["Ají amarillo", "Ajo", "apio", "Nabo", "Ñame", "Rábano", "Remolacha", "Uva", "Zanahoria"]);
  });
  it("go by the scale's code first, as numbers, and by name where there is none", () => {
    const rows = [{ name: "Ñora", code: null }, { name: "Naranja", code: "15" }, { name: "Ajo", code: null }, { name: "Kiwi", code: "9" }];
    expect(rows.sort(byShelfCode).map((r) => r.name)).toEqual(["Kiwi", "Naranja", "Ajo", "Ñora"]);
  });
});

describe("prices waiting on the tablet of a shop on its own scale", () => {
  const at = (time: string) => new Date(`2026-12-29T${time}:00+01:00`);
  it("opens on them outside closing hours only", () => {
    expect(["06:00", "09:00", "14:30", "19:59"].map((t) => opensOnPrices(4, at(t)))).toEqual([true, true, true, true]);
    expect(["20:00", "21:30", "00:30", "05:59"].map((t) => opensOnPrices(4, at(t)))).toEqual([false, false, false, false]);
    expect(opensOnPrices(0, at("09:00"))).toBe(false);
  });
  it("says how many, and nothing at none", () => {
    expect([pricesWaitingWords(4), pricesWaitingWords(1), pricesWaitingWords(0)]).toEqual(["4 precios nuevos para la balanza", "1 precio nuevo para la balanza", null]);
  });
});

it("a drawer within the tolerance says «Cuadra» and nothing that contradicts it", () => {
  const plain = (text: string) => text.replaceAll("\u00a0", " ");
  expect(plain(verdict(-0.56).text)).toBe("Cuadra. Diferencia: −0,56 €");
  // The last line of the sum beside it, on the tablet and for the owner.
  expect([-56, 56, 0, -100, -101, 260].map(differenceLine)).toEqual([
    { label: "Diferencia", value: "−0,56" },
    { label: "Diferencia", value: "+0,56" },
    { label: "Cuadra", value: "0,00" },
    { label: "Diferencia", value: "−1,00" },
    { label: "Faltan", value: "1,01" },
    { label: "Sobran", value: "2,60" },
  ]);
});
