import { expect, it } from "vitest";
import { QUESTION_WORDS } from "@/lib/closing/question-words";
import { wasteQuestion } from "@/lib/closing/questions";
import { uuid } from "../../support/till-world";

const words = QUESTION_WORDS.over_stock;

it("«¿Seguro?» says what was typed and never what the record holds, and «Sí» is the same entry with its answer", () => {
  const payload = { product_id: uuid(1), grams: 40_000, entry: "typed" as const };
  const asked = wasteQuestion(40_000, { row: { shop_id: 1, product_id: uuid(1), remaining_grams: 12_340, remaining_crates: 1.2 }, caseSize: 10_000 });
  expect(asked?.question).toBe("over_stock");
  const said = words?.({ ...asked?.data, product: "Tomate Daniela" }, { kind: "waste", payload }, null);
  expect(said).toEqual({
    question: "¿Seguro? Son 40,000 kg de Tomate Daniela.",
    text: "Mira si la cantidad está bien.",
    answers: [
      { label: "Cambiar", then: "form" },
      { label: "Sí, está bien", payload: { ...payload, answers: { over_stock: "yes" } } },
    ],
  });
  expect(JSON.stringify(said)).not.toContain("12,34");
});

it("by unit it counts units, and other kinds have no such question", () => {
  const unit = (units: number) => words?.({ product: "Refresco" }, { kind: "waste", payload: { product_id: uuid(1), units, entry: "units" } }, null)?.question;
  expect([unit(1), unit(30)]).toEqual(["¿Seguro? Es 1 unidad de Refresco.", "¿Seguro? Son 30 unidades de Refresco."]);
  expect(words?.({}, { kind: "day_finish", payload: {} }, null)).toBeNull();
});
