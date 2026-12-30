import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DayCloseScreen } from "@/components/admin/day-close/DayCloseScreen";
import { markOf } from "@/lib/closing/mark";
import { mergedDay } from "@/lib/closing/merge";
import type { DayCount } from "@/lib/closing/types";
import { shopEvenings } from "@/lib/day-close/evening";
import { shopEvening, type ShopClosing } from "@/lib/day-close/shop-evening";
import { dayVerdict } from "@/lib/day-close/words";
import type { FeatureKey } from "@/lib/features/registry";
import { at, counts, DAY, drawer, finish, info, LIST, total, waste } from "../closing/world";
import { EVENING_DAY, eveningRaw, eveningView } from "../fixtures/evening";
import { uuid } from "../support/till-world";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }), unstable_rethrow: () => undefined }));

const nbsp = (text: string | null) => text && text.replace(/\u00a0/g, " ");
/** Shop 3 on Monday 28, all of it typed and closed at 21:40. */
const closing = (more: Partial<ShopClosing> = {}): ShopClosing => ({
  ...mergedDay(info(), DAY, [waste(1, { at: at("20:24") }), counts(2, LIST.slice(0, 6)), total(3, 592.4, { at: at("21:03") }), drawer(4, 290.85), finish(5, at("21:40"))]),
  shop_id: 3, opening: "open", till_on: false, ...more,
});
const LIVE: readonly FeatureKey[] = ["close_shop", "waste", "shelf_count", "scale_sales", "cash_count"];
const now = new Date(at("21:50"));
const evening = (c = closing(), more: { on?: readonly FeatureKey[]; now?: Date; counts?: DayCount[] } = {}) =>
  shopEvening(c, { shopName: "Tienda 3", now: more.now ?? now, nameOf: (id) => (id === LIST[0] ? "Plátano" : "Kiwi"), on: (key) => (more.on ?? LIVE).includes(key), counts: more.counts });

describe("one shop's evening", () => {
  it("says when it closed and what each step holds, with the way to change it", () => {
    const e = evening();
    expect(e.closed).toBe("Cerró a las 21:40.");
    expect(e.steps.map((s) => [s.title, nbsp(s.figure), s.word, s.key && [s.key.label, s.key.href]])).toEqual([
      ["Merma", "1 apunte, 3,000 kg", "", null],
      ["Qué queda", "6 de 8", "A medias", ["Cambiar", "/pos/3?cerrar=2026-12-28&paso=queda"]],
      ["Ventas de la balanza", "592,40 €", "Hecho", ["Cambiar", "/pos/3?cerrar=2026-12-28&paso=ventas"]],
      ["Contar el dinero", "contado", "Hecho", ["Cambiar", "/pos/3?cerrar=2026-12-28&paso=dinero"]],
    ]);
  });

  it("three times «Sin hacer» where nobody closed; next morning the shelf has no key any more, after 30 days nothing has", () => {
    const empty = closing({ ...mergedDay(info(), DAY, []) });
    expect(evening(empty).steps.slice(1).map((s) => [s.word, s.key?.label])).toEqual([["Sin hacer", "Apuntar"], ["Sin hacer", "Apuntar"], ["Sin hacer", "Apuntar"]]);
    expect([evening(empty).closed, evening({ ...empty, state: "closed" }).closed]).toEqual(["Sin cerrar.", "Ese día no abrió."]);
    expect(evening(closing(), { now: new Date(at("09:00", "2026-12-29")) }).steps.map((s) => s.key !== null)).toEqual([false, false, true, true]);
    expect(evening(closing(), { now: new Date("2027-01-28T09:00:00+01:00") }).steps.some((s) => s.key !== null)).toBe(false);
  });

  it("does not say «Sin hacer» over products that were counted outside the list", () => {
    const empty = closing({ ...mergedDay(info(), DAY, []) });
    const counted = (id: string, voided = false): DayCount => ({ count_id: uuid(Number(voided) + 50), shop_id: 3, day: DAY, product_id: id, grams: 5_000, units: null, quarters: null, counted_at: at("20:45"), voided_at: voided ? at("20:50") : null } as DayCount);
    const step = (counts: DayCount[]) => evening(empty, { counts }).steps.find((s) => s.title === "Qué queda")!;
    expect([step([counted(LIST[0])]).word, nbsp(step([counted(LIST[0])]).figure), step([counted(LIST[0])]).key?.label]).toEqual(["A medias", "1 producto contado", "Cambiar"]);
    expect(step([counted(LIST[0], true)]).word).toBe("Sin hacer");
  });

  it("names no step whose switch is off, and a waste entry of the past all the same", () => {
    expect(evening(closing(), { on: ["close_shop"] }).steps.map((s) => s.id)).toEqual(["waste"]);
    expect(evening(closing(), { on: ["close_shop"] }).drawer).toBeNull();
  });

  it("each record can be taken back, in a sentence that says what becomes of the sums", () => {
    const ask = evening().steps.flatMap((s) => s.notes.map((n) => [nbsp(n.figure), n.detail, n.undo?.kind, nbsp(n.undo?.question ?? null), n.undo?.text, n.undo?.verb, n.undo?.ids]));
    expect(ask).toEqual([
      ["3,000 kg", "20:24, escrito a mano", "waste", "¿Anular 3,000 kg de Plátano?", "Vuelven al stock de Tienda 3. Si después se ha contado este producto, vale lo contado.", "Anular merma", [uuid(1)]],
      ["592,40 €", "21:03", "total", "¿Anular el total de 592,40 €?", "El día se queda sin datos de ventas hasta que se apunte otro.", "Anular total", [uuid(3)]],
      ["290,85 €", "21:08", "cash", "¿Anular el recuento de 290,85 €?", "El dinero de ese día se queda sin contar.", "Anular recuento", [uuid(4)]],
    ]);
  });

  it("what was taken back stays, grey, with its hour, and is out of the sum", () => {
    const c = closing();
    const [first] = evening({ ...c, waste: c.waste.map((w) => ({ ...w, doubtful: true, voided_at: at("22:10") })) }).steps;
    expect([first.figure, first.notes[0].undone, first.notes[0].mark]).toEqual(["nada", "Anulada: 22:10", null]);
  });

  it("a product counted twice is one line, and both answers go together", () => {
    const count = (n: number, time: string, grams: number, more: Partial<DayCount> = {}): DayCount => ({
      count_id: uuid(n), shop_id: 3, product_id: LIST[0], day: DAY, counted_at: at(time), received_at: at(time), grams, units: null, quarters: grams / 4500, difference: null, most: 0,
      first: false, doubtful: false, asked: false, late: false, voided_at: null, ...more,
    });
    const step = (list: DayCount[]) => evening(closing(), { counts: list }).steps[1].notes;
    const [line, ...rest] = step([count(1, "20:44", 0), count(2, "20:45", 9000, { doubtful: true }), count(3, "20:45", 9000, { shop_id: 1 })]);
    expect(rest).toEqual([]);
    expect([line.title, nbsp(line.figure), line.detail, line.mark?.text, line.undo?.ids]).toEqual(["Plátano", "9,000 kg", "20:45, por cajas", "Sin confirmar", [uuid(1), uuid(2)]]);
    expect(step([count(1, "20:44", 0, { voided_at: at("22:00") })])[0]).toMatchObject({ figure: "nada", undone: "Anulado: 22:00" });
  });

  it("marks: late or odd and unasked is for the owner to look at; confirmed is only told", () => {
    expect([markOf({}), markOf({ asked: true }), markOf({ late: true, asked: true, doubtful: true })?.text, markOf({ doubtful: true })?.warn, markOf({ doubtful: true, asked: true })]).toEqual([null, null, "Sin confirmar", true, { text: "Confirmado en la tienda", warn: false }]);
  });
});

describe("«Las tiendas» with «Cerró»", () => {
  const at3 = (finished: (string | null)[]) => finished.map((finished_at, i): ShopClosing => closing({ shop_id: i + 1, finished_at }));
  const cells = (finished: (string | null)[], openDay = false) => {
    const table = shopEvenings({ ...eveningView({}, { openDay }), closings: at3(finished) }, openDay ? EVENING_DAY : "2026-12-29", ["close_shop"]);
    return table && { heads: table.heads, closed: table.rows.map((r) => [r.cells[0].text, r.cells[0].warn ?? false]), note: table.note, total: table.total?.cells };
  };

  it("the hour of each; one that did not close is amber once the day is over", () => {
    expect(cells([at("21:04"), at("21:11"), at("21:40")])).toEqual({ heads: ["Cerró", "Ventas, €"], closed: [["21:04", false], ["21:11", false], ["21:40", false]], note: null, total: ["", "2.149,90"] });
    expect(cells([at("21:04"), null, at("09:10", "2026-12-29")])?.closed).toEqual([["21:04", false], ["Sin cerrar", true], ["el 29/12", false]]);
    expect(cells([at("21:04"), null, at("00:20", "2026-12-29")], true)?.closed).toEqual([["21:04", false], ["sin cerrar", false], ["00:20", false]]);
  });

  it("before the closing was used no shop is blamed: one sentence says it", () => {
    expect(cells([null, null, null])).toMatchObject({ closed: [["–", false], ["–", false], ["–", false]], note: "Ese día no se cerró ninguna tienda desde la tablet." });
  });

  it("the row opens the shop's evening", () => {
    const view = { ...eveningView({}, { openDay: false }), closings: at3([at("21:04"), at("21:11"), at("21:40")]) };
    const html = renderToStaticMarkup(createElement(DayCloseScreen, { view, today: "2026-12-29", defaultDay: DAY, now, problem: null, buying: null, links: {}, switchedOn: ["close_shop"], shopEvenings: [evening()] }));
    expect(html.match(/<button[^>]*after:inset-0[^>]*>Tienda 3/)).not.toBeNull();
    expect(html.match(/after:inset-0/g)).toHaveLength(1);
  });
});

describe("a stock below zero (decision 62)", () => {
  const below = (shop: number) => eveningRaw().stock.map((r) => (r.shop_id === shop ? { ...r, opening_grams: r.opening_grams - r.closing_grams - 1500, closing_grams: -1500 } : r));
  it("never says that the kilos match", () => {
    expect(dayVerdict(eveningView({ stock: below(2) }, { openDay: false }), "")).toEqual({
      tone: "warn",
      text: "Los kilos cuadran al gramo en la Tienda 1, según lo registrado. En la 2 las cuentas salen, pero falta alguna entrada: hay productos por debajo de cero: Naranja −1,500 kg en la 2.",
    });
  });
});
