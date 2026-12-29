import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { cashDoor } from "@/components/pos/closing/cash/door";
import { STEP_FEATURES, STEPS } from "@/components/pos/closing/steps";
import { pricesDoor } from "@/components/pos/prices/door";
import { FEATURES } from "@/lib/features/registry";
import { STEP_SLUGS, STEP_WORDS, closedAtText, missingHead, missingList } from "@/lib/closing/words";
import { CLOSING_STEPS } from "@/lib/closing/types";
import { at, DAY } from "./world";

it("no switch is live before its step is there, and no example step is in the product", () => {
  for (const id of CLOSING_STEPS) {
    if (!FEATURES[STEP_FEATURES[id]].pending) expect(STEPS.map((s) => s.id), id).toContain(id);
  }
  for (const folder of ["counts", "scale-sales", "cash"]) expect(readFileSync(`src/components/pos/closing/${folder}/step.tsx`, "utf8")).not.toContain("example-steps");
  if (!FEATURES.scale_price_list.pending) expect(pricesDoor).not.toBeNull();
  if (cashDoor !== null) expect(cashDoor.feature).toBe("cash_count");
});

it("says what is missing, and when it closed", () => {
  expect(missingList([...CLOSING_STEPS])).toBe("contar qué queda, el total de la balanza y contar el dinero");
  expect([missingList(["counts"]), missingHead(3), missingHead(1), missingHead(0)]).toEqual(["contar qué queda", "Faltan 3 pasos", "Falta 1 paso", "Todo hecho"]);
  expect(closedAtText(at("21:40"), DAY)).toBe("A las 21:40.");
  expect(closedAtText(at("00:20", "2026-12-29"), DAY)).toBe("A las 00:20.");
  expect(closedAtText(at("08:05", "2026-12-29"), DAY)).toBe("El martes 29 a las 08:05.");
  expect(CLOSING_STEPS.every((id) => Object.values(STEP_SLUGS).includes(id) && STEP_WORDS[id].verb !== "")).toBe(true);
});
