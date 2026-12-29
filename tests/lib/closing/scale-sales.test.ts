import { describe, expect, it } from "vitest";
import { QUESTION_WORDS } from "@/lib/closing/question-words";
import { edited, emptyDraft, missingWords, nextStep, readTotal, scaleEntry, scaleFacts, scaleRows, withOwnTotals, type ScaleInfo } from "@/lib/closing/scale-sales";
import { back, MONDAY, scaleInfo, tap, typed, type Evening } from "../../support/scale-world";

/** The acceptance cases of E.md section 6. H: Shop 3, one scale, Saturday 26 took 612,40 and was cleared. */
const saturday = (reset = true): Evening => ({ day: back(2), scales: [{ total: 612.4, reset }] });
const H = scaleInfo([saturday()]);
const NOT_CLEARED = scaleInfo([saturday(false)]);
const YES = "Sí, está borrado";

const spaces = (s: string) => s.replace(/\s/g, " ");
const asks = (draft: ReturnType<typeof typed>, info: ScaleInfo) => {
  const next = nextStep(draft, info, info.today);
  if (next.kind !== "ask") return { id: next.kind, question: "", keys: [] as string[] };
  return { id: next.ask.id, question: spaces(next.ask.question), keys: next.ask.keys.map((k) => spaces(k.label)) };
};
const ready = (draft: ReturnType<typeof typed>, info: ScaleInfo, labels: string[]) => {
  const { next } = tap(draft, info, labels);
  if (next.kind !== "ready") throw new Error(`not ready: ${JSON.stringify(next)}`);
  return next;
};

it("reads a figure as it is shown and as the pad keeps it; what is none is null, never 0", () => {
  expect(["1.204,80", "1204,80", "592,4", "282,25+310,15", "282,25 + 310,15", "0"].map(readTotal)).toEqual([120480, 120480, 59240, 59240, 59240, 0]);
  expect(["", "1.20", "12.3,4", "abc", "1,234"].map(readTotal)).toEqual([null, null, null, null, null]);
});

it("says why the key is grey: a blank scale and a zero are never a total", () => {
  const rows = (...t: (string | null)[]) => scaleRows(scaleFacts(H, MONDAY), typed(...t));
  expect(missingWords(rows(""))).toBe("Falta el total.");
  expect(missingWords(rows("592,40", ""))).toBe("Falta la balanza 2.");
  expect(missingWords(rows("592,40", null))).toBeNull();
  expect(missingWords(rows("0"))).toBe("0,00 € no es un total. Si no se ha usado, toca «Hoy no se usó».");
  expect(nextStep({ ...typed("592,40"), confirmed: false }, H, MONDAY)).toEqual({ kind: "form" });
  expect(edited(typed("1"), [{ no: 1, text: "2" }])).toEqual({ scales: [{ no: 1, text: "2" }], confirmed: false, said: {} });
  expect(emptyDraft([1, 2]).scales).toHaveLength(2);
});

describe("the ordinary evening and the last question", () => {
  it("asks only whether it is cleared, naming what is noted", () => {
    const draft = typed("282,25+310,15");
    const ask = nextStep(draft, H, MONDAY);
    expect(ask).toMatchObject({ kind: "ask", ask: { id: "cleared", question: "¿Está ya borrado el total en la balanza?" } });
    expect(spaces(ask.kind === "ask" ? ask.ask.text! : "")).toBe("Si no, bórralo ahora. Aquí ya está apuntado: 592,40 €.");
    expect(ready(draft, H, [YES])).toMatchObject({ takings: 592.4, payload: { day_from: MONDAY, scales: [{ scale_no: 1, printed_total: 592.4, was_reset: true }] } });
    expect(ready(draft, H, ["No, o no lo sé"]).payload.scales).toEqual([{ scale_no: 1, printed_total: 592.4, was_reset: false }]);
  });

  it("with two scales asks which one is left", () => {
    const two = scaleInfo([{ day: back(2), scales: [{ total: 400 }, { no: 2, total: 200 }] }]);
    const draft = typed("300,00", "292,40");
    expect(asks(draft, two).keys).toEqual(["Sí, las dos", "No, o no lo sé"]);
    expect(tap(draft, two, ["No, o no lo sé"]).next).toMatchObject({ kind: "ask", ask: { question: "¿Cuál falta?" } });
    expect(ready(draft, two, ["No, o no lo sé", "Balanza 2"]).payload.scales.map((s) => "was_reset" in s && s.was_reset)).toEqual([true, false]);
  });

  it("a total not confirmed goes as not cleared: what «Terminar» sends", () => {
    expect(scaleEntry(typed("592,40"), scaleFacts(H, MONDAY)).scales).toEqual([{ scale_no: 1, printed_total: 592.4, was_reset: false }]);
  });
});

describe("does the total hold another day?", () => {
  it("after «No»: the sum, and each key names its amount", () => {
    const draft = typed("1.204,80");
    expect(asks(draft, NOT_CLEARED)).toEqual({ id: "not_reset", question: "¿Este total lleva también lo del sábado 26?", keys: ["Sí: hoy son 592,40 €", "No: hoy son 1.204,80 €"] });
    expect(ready(draft, NOT_CLEARED, ["Sí", YES]).payload.scales).toEqual([{ scale_no: 1, printed_total: 1204.8, was_reset: true, deducts: true, deducts_day: back(2) }]);
    expect(ready(draft, NOT_CLEARED, ["No", YES]).payload).toMatchObject({ scales: [{ deducts: false }], answers: { includes_previous: "only_today", much_higher: "yes" } });
  });

  it("asks from half as much again, and not a cent below", () => {
    expect(asks(typed("918,60"), H).keys).toEqual(["Sí: hoy son 306,20 €", "No: hoy son 918,60 €"]);
    expect(asks(typed("918,59"), H).id).toBe("cleared");
  });

  it("asks nothing where the paper is smaller than the last total", () => {
    expect(ready(typed("592,40"), NOT_CLEARED, [YES]).payload.scales).toEqual([{ scale_no: 1, printed_total: 592.4, was_reset: true, deducts: false }]);
  });

  const skipped = scaleInfo([{ day: back(4), scales: [{ total: 540 }] }], { without: [back(2)] });

  it("an opening day without a total is question 6 and not 5", () => {
    const draft = typed("1204,80");
    expect(asks(draft, skipped)).toEqual({
      id: "skipped_day",
      question: "El sábado 26 no tiene total. ¿Este lleva también lo del sábado 26?",
      keys: ["Sí, sábado 26 y hoy: 1.204,80 €", "No, solo hoy: 1.204,80 €"],
    });
    expect(ready(draft, skipped, ["Sí", YES]).payload.day_from).toBe(back(2));
    expect(ready(draft, skipped, ["No", YES]).payload).toMatchObject({ day_from: MONDAY, answers: { skipped_day: "only_today", includes_previous: "only_today" } });
  });

  it("several days: from the first, and no question about the amount", () => {
    const week = scaleInfo([{ day: back(6), scales: [{ total: 600 }] }], { without: [back(5), back(4), back(2)] });
    expect(asks(typed("2400"), week).question).toBe("No hay total desde el miércoles 23. ¿Este lleva también lo de esos días?");
    expect(ready(typed("2400"), week, ["Sí, desde el miércoles 23", YES])).toMatchObject({ takings: 2400, payload: { day_from: back(5) } });
  });

  it("«Otros días» lists every day back to the last total", () => {
    const unset = scaleInfo([{ day: back(4), scales: [{ total: 600 }] }], { without: null, previous: back(4) });
    const draft = typed("1500");
    expect(asks(draft, unset).id).toBe("not_reset");
    const list = tap(draft, unset, ["Otros días"]).next;
    expect(list.kind === "ask" && list.ask.keys.map((k) => k.label)).toEqual(["Solo hoy", "Ayer", "El sábado 26", "El viernes 25", "El jueves 24"]);
    expect(ready(draft, unset, ["Otros días", "El sábado 26", YES])).toMatchObject({ takings: 1500, payload: { day_from: back(2) } });
    expect(ready(draft, unset, ["Otros días", "El jueves 24", YES])).toMatchObject({ takings: 900, payload: { day_from: back(3), scales: [{ deducts: true }] } });
  });

  it("another day than today is closed: «hoy» is that day's name", () => {
    const later = scaleInfo([saturday(false)], { today: "2026-12-29", previous: MONDAY });
    expect(nextStep(typed("1204,80"), later, MONDAY)).toMatchObject({ ask: { keys: [{ label: expect.stringMatching(/^Sí: lunes 28 son /) }, {}] } });
  });
});

describe("the number", () => {
  it("ten times too high: the other figure, and no other question", () => {
    for (const figure of ["5924", "59240"]) {
      expect(asks(typed(figure), H).keys[0]).toBe("Sí, 592,40 €");
      expect(ready(typed(figure), H, ["Sí", YES]).takings).toBe(592.4);
    }
    expect(asks(typed("1950"), H).keys).toEqual(["Está bien", "Corregir"]);
  });

  it("ten times too low (decision 23), and a slow day is not asked", () => {
    expect(asks(typed("59,24"), H)).toMatchObject({ id: "much_lower", question: "59,24 € es mucho menos que un día normal. ¿Son 592,40 €?" });
    expect(asks(typed("130,00"), H).id).toBe("cleared");
  });

  it("the figure of an earlier evening; with two scales the other key is «Hoy no se usó»", () => {
    expect(asks(typed("612,40"), H)).toEqual({ id: "repeat", question: "612,40 € es justo lo del sábado 26. ¿Es el papel de hoy?", keys: ["Sí, es el de hoy", "No, corregir"] });
    const two = scaleInfo([{ day: back(2), scales: [{ total: 400 }, { no: 2, total: 310 }] }]);
    expect(asks(typed("300", "310"), two).keys).toEqual(["Sí, es el de hoy", "Hoy no se usó"]);
    expect(ready(typed("300", "310"), two, ["Hoy no se usó", YES]).takings).toBe(300);
  });

  it("the same figure on both scales", () => {
    const two = scaleInfo([{ day: back(2), scales: [{ total: 400 }, { no: 2, total: 200 }] }]);
    expect(asks(typed("300", "300"), two).question).toBe("Las balanzas 1 y 2 dan lo mismo: 300,00 €. ¿Es el mismo papel?");
    const once = ready(typed("300", "300"), two, ["Sí, contarlo una vez", YES]);
    expect([once.takings, once.payload.answers]).toEqual([300, { scale_missing: "gone" }]);
  });

  it("no scale used: a real zero, once said", () => {
    expect(asks(typed(null), H).question).toBe("Hoy no se ha usado ninguna balanza. ¿La tienda no ha vendido nada?");
    expect(ready(typed(null), H, ["No ha vendido nada"])).toMatchObject({ takings: 0, payload: { scales: [{ scale_no: 1, unused: true }] } });
  });
});

describe("without a network", () => {
  it("knows on Monday what was typed on Saturday and is still here", () => {
    const own = { event_id: "x", shop_id: 3 as const, day: back(2), occurred_at: "2026-12-26T20:00:00Z", kind: "scale_sales" as const, payload: { day_from: back(2), scales: [{ scale_no: 1, printed_total: 612.4, was_reset: false }] } };
    const info = withOwnTotals(scaleInfo([{ day: back(4), scales: [{ total: 540 }] }]), [own]);
    expect(info.scale_totals[0]).toMatchObject({ day: back(2), printed_total: 612.4, was_reset: false, takings: 612.4 });
    expect(asks(typed("1204,80"), info).id).toBe("not_reset");
  });
});

describe("the words", () => {
  it("no sentence blames, and nothing names a scale's make or a time", async () => {
    const source = (await import("node:fs")).readFileSync("src/lib/closing/scale-words.ts", "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    expect(source).not.toMatch(/olvid|\berror\b|\bmal\b|culpa|borraste|acumulado|\brobo\b|D-900|minuto/i);
  });

  it("a later total: each key says what that evening then took", () => {
    const data = { scale_no: 1, day: back(1), total: 250, later_day: MONDAY, later_total: 400 };
    const said = QUESTION_WORDS.later_total!(data, { kind: "scale_sales", payload: { day_from: back(1), scales: [{ scale_no: 1, printed_total: 250, was_reset: false }] } }, null)!;
    expect(spaces(said.question)).toBe("El lunes 28 ya tiene un total: 400,00 €. ¿Lleva también estos 250,00 € del domingo 27?");
    expect(said.answers.map((a) => [spaces(a.label), "payload" in a && (a.payload as { answers: object }).answers])).toEqual([
      ["Sí: lunes 28 son 150,00 €", { later_total: "includes_this" }],
      ["No: lunes 28 son 400,00 €", { later_total: "only_its_own" }],
    ]);
  });
});
