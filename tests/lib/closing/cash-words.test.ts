import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { cashSum } from "@/lib/closing/cash";
import { drawerSum, notChecked, verdict, whyNot, withoutBizum } from "@/lib/closing/cash-words";

const plain = (s: string) => s.replace(/\s/g, " ");
const day = { booking: null, tickets: { count: 1, total: 100, bizum: 0 }, movements: [], float: { amount: null, day: null, after_cash: null, counted_before: false } };

it("says words from above 1,00 and turns amber from 5,00, either way", () => {
  const said = [0, -0.35, 1, -1.01, 4.99, -5, -7.4].map((d) => verdict(d)).map((v) => [plain(v.text), v.amber]);
  expect(said).toEqual([
    ["Cuadra", false], ["Cuadra. Diferencia: −0,35 €", false], ["Cuadra. Diferencia: 1,00 €", false], ["Faltan 1,01 €", false],
    ["Sobran 4,99 €", false], ["Faltan 5,00 €", true], ["Faltan 7,40 €", true],
  ]);
});

it("says why there is no result, and shows the sum without the Bizum where only that is missing", () => {
  const sum = cashSum({ opening_float: 100, card_total: 10, bizum_total: null, counted: 150 }, { day });
  expect([sum.status, sum.difference, sum.without_bizum]).toEqual(["unknown", null, 190]);
  expect(whyNot(sum, false)).toEqual(["Falta el Bizum."]);
  expect(notChecked(sum)).toBe("falta el Bizum");
  expect(plain(withoutBizum(190, 150))).toBe("Sin los Bizum debería haber 190,00 €. Contado, 150,00 €.");
  expect(drawerSum(sum)).toBeNull();
  const card = { missing: ["card" as const, "bizum" as const], previous_day: null, takings_from: "till" as const };
  expect(notChecked(card)).toBe("sin comprobar: falta la tarjeta");
  expect(notChecked({ ...card, missing: ["previous_count"], previous_day: "2026-12-26" })).toBe("sin comprobar: no se sabe qué quedó el sábado 26");
  expect(drawerSum(cashSum({ opening_float: 100, card_total: 10, bizum_total: 0, counted: 190 }, { day }))?.result).toEqual({ label: "Debería haber", value: "190,00", unit: "€" });
});

it("names nobody and accuses nobody", () => {
  const source = ["src/lib/closing/cash-words.ts", "src/lib/admin/cash-month.ts"].map((f) => readFileSync(f, "utf8")).join("").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  expect(source).not.toMatch(/\brobo\b|\berror\b|culpa|responsable|descuadre|empleado/i);
});
