import { afterEach, describe, expect, it, vi } from "vitest";
import { AWAKE_MS, keepAwake } from "@/hooks/useKeepAwake";
import {
  confirmed,
  doubtBefore,
  EMPTY_DRAFT,
  changedFrom,
  inOpenedOrder,
  isTicked,
  PriceDraftSchema,
  sameLists,
  seenOnScreen,
  settled,
  shownPrice,
  toggleTick,
  viewOf,
  waitingRows,
  type PriceDraft,
} from "@/lib/closing/prices";
import {
  cameBackLine,
  changedUnderYou,
  confirmedLine,
  copiedList,
  doubtWords,
  newHereLine,
  offerNote,
  offlineLine,
  ownerLine,
  reachSentence,
  resumenLine,
  rowName,
  savedToast,
  speaksToday,
  tableFoot,
  tickedLine,
  type ShopStatus,
} from "@/lib/closing/price-words";
import { PricesSetPayloadSchema } from "@/lib/closing/events";
import type { ChangedPrice } from "@/lib/closing/types";
import { scaleAgainstTill, scaleOffer, scaleOfferSentence } from "@/lib/offer-text";
import type { Entry } from "@/lib/offline/outbox";
import { uuid } from "../../support/till-world";

/** "Precios nuevos": what the tablet and the owner make of the list. Tuesday 29 December 2026, list L of K.md. */

const MON = "2026-12-28";
const TUE = "2026-12-29";
const at = (time: string, day = TUE) => `${day}T${time}:00+01:00`;
const NOW = new Date(at("08:50"));

function row(n: number, name: string, more: Partial<ChangedPrice> = {}): ChangedPrice {
  return {
    product_id: uuid(n), name, code: null, price_per_kg: 2, unit_price: null, offer_units: null, offer_price: null,
    old_price_per_kg: 1, old_unit_price: null, old_offer_units: null, old_offer_price: null, changed_at: at("07:40"), since: at("07:40"), ...more,
  };
}
const TOMATO = row(1, "Tomate Daniela", { code: "12", price_per_kg: 2.15, old_price_per_kg: 1.95 });
const ORANGE = row(2, "Naranja", { code: "15", price_per_kg: 1.45, old_price_per_kg: 1.65 });
const COLA = row(3, "Refresco de cola Demo 2 L", { code: "31", price_per_kg: null, unit_price: 1.5, offer_units: 2, offer_price: 2.8, old_price_per_kg: null, old_unit_price: 1.5 });
const BANANA = row(4, "Plátano de Canarias", { price_per_kg: 2.55, old_price_per_kg: 2.35 });
const L = [TOMATO, ORANGE, COLA, BANANA];

let seq = 0;
function said(rows: readonly ChangedPrice[], time = "08:52", state: Entry["state"] = "pending", day = TUE): Entry {
  const id = uuid((seq += 1) + 500);
  return {
    id, seq, state, attempts: 0, label: { title: "Precios nuevos", detail: "" },
    event: { event_id: id, shop_id: 3, day, occurred_at: at(time, day), kind: "prices_set", payload: { prices: rows.map(shownPrice) } },
  };
}
const onScreen = (draft: PriceDraft, list: readonly ChangedPrice[], entries: readonly Entry[] = []) => seenOnScreen(draft, list, waitingRows(list, entries), at("08:50"));

describe("which rows are still to be keyed in", () => {
  it("hides what an entry of this tablet holds, at exactly that price, while it is held, on its way or arrived", () => {
    for (const state of ["held", "pending", "delivered"] as const) expect(waitingRows(L, [said(L, "08:52", state)])).toEqual([]);
    for (const state of ["refused", "question"] as const) expect(waitingRows(L, [said(L, "08:52", state)])).toEqual(L);
  });

  it("keeps a price published after the tap, or before it and not yet on the screen", () => {
    const sent = said([TOMATO], "08:52");
    const later = { ...TOMATO, price_per_kg: 2.25, changed_at: at("08:55") };
    const earlier = { ...TOMATO, price_per_kg: 2.25, changed_at: at("08:45") };
    expect(waitingRows([later], [sent])).toEqual([later]);
    expect(waitingRows([earlier], [sent])).toEqual([earlier]);
  });

  it("keeps a price that went away and came back after an offline tap", () => {
    const back = { ...ORANGE, old_price_per_kg: 1.45, changed_at: at("10:00") };
    expect(waitingRows([back], [said([ORANGE], "08:52")])).toEqual([back]);
  });

  it("puts a wrong tablet clock right, and forgives two minutes", () => {
    const sent = said([TOMATO], "05:52");
    expect(waitingRows([TOMATO], [sent])).toEqual([TOMATO]);
    expect(waitingRows([TOMATO], [sent], 3 * 3_600_000)).toEqual([]);
    expect(waitingRows([{ ...TOMATO, changed_at: at("08:53") }], [said([TOMATO], "08:52")])).toEqual([]);
  });

  it("sends each price exactly as shown, an accepted payload", () => {
    expect(shownPrice(COLA)).toEqual({ product_id: COLA.product_id, unit_price: 1.5, offer_units: 2, offer_price: 2.8 });
    expect(shownPrice(TOMATO)).toEqual({ product_id: TOMATO.product_id, price_per_kg: 2.15 });
    expect(PricesSetPayloadSchema.parse({ prices: L.map(shownPrice) }).prices).toHaveLength(4);
    const sixty = Array.from({ length: 60 }, (_, i) => row(100 + i, `P${i}`));
    expect(PricesSetPayloadSchema.parse({ prices: sixty.map(shownPrice) }).prices).toHaveLength(60);
  });
});

describe("ticks and what was seen", () => {
  it("a tick belongs to a price: change it and it is gone, and the row says what it said", () => {
    let draft = onScreen(EMPTY_DRAFT, L);
    draft = toggleTick(draft, TOMATO);
    expect(isTicked(draft, TOMATO)).toBe(true);
    const now = { ...TOMATO, price_per_kg: 2.25, changed_at: at("08:55") };
    draft = onScreen(draft, [now, ORANGE, COLA, BANANA]);
    expect(isTicked(draft, now)).toBe(false);
    expect(changedUnderYou(now, changedFrom(draft, now)!.main)).toBe("Ha cambiado: ponía 2,15.");
    // Also after leaving and coming back, and not after it is ticked.
    draft = onScreen(PriceDraftSchema.parse(JSON.parse(JSON.stringify(draft))), [now, ORANGE, COLA, BANANA]);
    expect(changedFrom(draft, now)?.main).toBe(2.15);
    expect(changedFrom(toggleTick(draft, now), now)).toBeNull();
    // Back to 2,15: the old tick does not come alive again.
    expect(isTicked(onScreen(draft, L), TOMATO)).toBe(false);
  });

  it("an undone or refused entry gives the rows back with their ticks; a delivered one forgets them at the next poll", () => {
    let draft = toggleTick(toggleTick(onScreen(EMPTY_DRAFT, L), TOMATO), ORANGE);
    draft = onScreen(draft, L, [said(L)]);
    expect([isTicked(draft, TOMATO), isTicked(draft, ORANGE)]).toEqual([true, true]);
    draft = onScreen(draft, []);
    expect(draft.ticks).toEqual({});
  });

  it("with nothing left the last list stays in grey, and says when it was confirmed and by whom", () => {
    const shown = onScreen(EMPTY_DRAFT, L);
    const mine = confirmed(shown, L, at("08:52"));
    expect(settled(mine, null)).toEqual({ rows: L, at: at("08:52"), mine: true });
    expect(settled(onScreen(mine, []), at("08:52"))).toEqual({ rows: L, at: at("08:52"), mine: true });
    // Another tablet later, then: not "these".
    expect(settled(mine, at("09:20"))).toMatchObject({ mine: false, at: at("09:20") });
    // Another tablet confirmed what this one had on screen.
    expect(settled(onScreen(shown, []), at("09:05"))).toEqual({ rows: L, at: at("09:05"), mine: false });
    // The list only went away (a product taken off sale): nothing is shown as confirmed.
    expect(settled(onScreen(shown, []), at("09:05", MON))).toMatchObject({ rows: [] });
    expect(settled(EMPTY_DRAFT, null)).toEqual({ rows: [], at: null, mine: false });
  });

  it("new ones go to the end while the list is open, and by code the next time", () => {
    const lemon = row(9, "Limón", { code: "13", price_per_kg: 1.75 });
    const open = L.map((r) => r.product_id);
    expect(inOpenedOrder([TOMATO, lemon, ORANGE, COLA, BANANA], open).map((o) => [o.row.name, o.added])).toEqual([
      ["Tomate Daniela", false], ["Naranja", false], ["Refresco de cola Demo 2 L", false], ["Plátano de Canarias", false], ["Limón", true],
    ]);
    expect(inOpenedOrder([TOMATO, lemon], null).every((o) => !o.added)).toBe(true);
  });
});

describe("«Ya están puestos» asks", () => {
  const shown = (rows: readonly ChangedPrice[]) => inOpenedOrder(rows, null);
  const seen = onScreen(EMPTY_DRAFT, L);
  const tick = (rows: readonly ChangedPrice[]) => rows.reduce(toggleTick, seen);

  it("nothing when none is ticked and nothing moved, or all are ticked, or there is none", () => {
    expect(doubtBefore(shown(L), seen)).toBeNull();
    expect(doubtBefore(shown(L), tick(L))).toBeNull();
    expect(doubtBefore([], seen)).toBeNull();
  });

  it("names what is not ticked, three at most", () => {
    const words = doubtWords(doubtBefore(shown(L), tick([TOMATO, ORANGE]))!, 4);
    expect(words).toEqual({ question: "Quedan 2 sin marcar: Refresco de cola Demo 2 L y Plátano de Canarias. ¿Están puestos también?", yes: "Sí, todos puestos" });
    expect(doubtWords(doubtBefore(shown(L), tick([TOMATO]))!, 4).question).toBe("Quedan 3 sin marcar: Naranja, Refresco de cola Demo 2 L y Plátano de Canarias. ¿Están puestos también?");
    const sixty = Array.from({ length: 60 }, (_, i) => row(100 + i, `P${i}`));
    const draft = toggleTick(onScreen(EMPTY_DRAFT, sixty), sixty[0]);
    expect(doubtWords(doubtBefore(shown(sixty), draft)!, 60).question).toBe("Quedan 59 sin marcar, entre ellos P1, P2 y P3. ¿Están puestos también?");
  });

  it("a price that went and came back under somebody's eyes is said to have come back", () => {
    const back = { ...ORANGE, price_per_kg: 1.65 };
    const moved = onScreen(EMPTY_DRAFT, [{ ...ORANGE, price_per_kg: 1.45 }]);
    expect(changedFrom(moved, back)).not.toBeNull();
    expect(doubtBefore(shown([back]), moved)).toMatchObject({ back: [back], changed: [] });
  });

  it("names a change, an arrival and a price that came back, even with nothing ticked", () => {
    const now = { ...TOMATO, price_per_kg: 2.25 };
    expect(doubtWords(doubtBefore(shown([now, ORANGE]), seen)!, 2).question).toBe("Ha cambiado 1 precio mientras los ponías: Tomate Daniela, ahora 2,25 €/kg. ¿Está puesto?");
    const lemon = row(9, "Limón", { price_per_kg: 1.75 });
    const added = inOpenedOrder([TOMATO, lemon], [TOMATO.product_id]);
    expect(doubtWords(doubtBefore(added, seen)!, 2).question).toBe("Ha llegado 1 precio nuevo: Limón, 1,75 €/kg. ¿Está puesto?");
    const back = { ...ORANGE, price_per_kg: 1.65 };
    const fresh = onScreen(EMPTY_DRAFT, [back]);
    expect(doubtWords(doubtBefore(shown([back]), fresh)!, 1)).toEqual({ question: "Naranja cambió y ha vuelto a 1,65 €/kg. ¿Está puesto?", yes: "Sí, está puesto" });
    expect(cameBackLine(back)).toBe("Cambió y ha vuelto a 1,65. Comprueba que la balanza pone 1,65.");
  });
});

describe("offers, as a scale takes them", () => {
  it("price per unit, rounded down, and said when it is not exact", () => {
    expect(scaleOfferSentence(scaleOffer(2, 2.8)!)).toBe("2 uds salen a 2,80 €, como el cartel. 3 uds, 4,20 €.");
    expect(scaleOfferSentence(scaleOffer(2, 2.75)!)).toBe("No es exacto: 2 uds salen a 2,74 €, un céntimo menos que el cartel. 3 uds, 4,11 €.");
    expect(scaleOfferSentence(scaleOffer(3, 2)!)).toBe("No es exacto: 3 uds salen a 1,98 €, 2 céntimos menos que el cartel. 4 uds, 2,64 €.");
    expect(scaleOffer(100, 0.99)).toBeNull();
    expect(scaleAgainstTill(1.5, 2, 2.8)).toBe("3 uds son 4,20 € en la balanza y 4,30 € en la tablet");
  });

  it("a row keys in only what moved", () => {
    expect(viewOf(COLA)).toMatchObject({ unit: "ud", key: false, offer: { kind: "set", key: true, isNew: true } });
    const priceOnly = { ...COLA, unit_price: 1.6, old_offer_units: 2, old_offer_price: 2.8 };
    expect(viewOf(priceOnly)).toMatchObject({ key: true, offer: { kind: "set", key: false } });
    expect(offerNote(viewOf(priceOnly).offer!)).toBe("La oferta sigue: desde 2, a 1,40 €/ud.");
    const ended = { ...COLA, offer_units: null, offer_price: null, old_offer_units: 2, old_offer_price: 2.8 };
    expect(viewOf(ended).key).toBe(false);
    expect(offerNote(viewOf(ended).offer!)).toBe("Quita la oferta: desde 2 unidades, a 1,40 €.");
    expect(offerNote(viewOf({ ...COLA, offer_units: 100, offer_price: 0.99 }).offer!)).toBe("Esta oferta no se puede poner en la balanza: pon solo el precio de una unidad.");
  });
});

describe("the owner's words", () => {
  const status = (more: Partial<ShopStatus> = {}): ShopStatus => ({ shop_id: 3, confirmed_at: at("09:05", MON), prices: L, unchecked: 0, overdue: false, ...more });

  it("Resumen: waiting, confirmed, since yesterday, older", () => {
    expect(resumenLine("Tienda 3", status(), new Date(at("08:00")))).toBe("Tienda 3: 4 sin confirmar desde las 07:40");
    expect(resumenLine("Tienda 3", status({ prices: [], confirmed_at: at("09:05") }), new Date(at("10:00")))).toBe("Tienda 3: confirmado a las 09:05");
    expect(resumenLine("Tienda 3", status(), new Date(at("08:00", "2026-12-30")))).toBe("Tienda 3: 4 sin confirmar desde ayer");
    expect(resumenLine("Tienda 3", status(), new Date("2027-01-02T08:00:00+01:00"))).toBe("Tienda 3: 4 sin confirmar desde el 29/12");
    expect(speaksToday(status({ prices: [] }), new Date(at("10:00")))).toBe(false);
  });

  it("Descarga: each case of a shop, and shops with the same list together", () => {
    expect(ownerLine(["Tienda 3"], status(), NOW)).toBe("Tienda 3: 4 sin confirmar, desde hoy a las 07:40.");
    expect(ownerLine(["Tienda 3"], status({ overdue: true }), new Date(at("08:00", "2026-12-30")))).toBe("Tienda 3: 4 sin confirmar, desde ayer a las 07:40. Puede estar vendiendo a los precios de antes.");
    expect(ownerLine(["Tienda 3"], status({ prices: [], confirmed_at: at("09:05") }), new Date(at("10:00")))).toBe("Tienda 3: confirmado hoy a las 09:05.");
    expect(ownerLine(["Tienda 3"], status({ prices: [TOMATO], confirmed_at: at("09:05") }), new Date(at("12:00")))).toBe("Tienda 3: 1 sin confirmar, desde hoy a las 07:40. Los de antes, confirmados hoy a las 09:05.");
    expect(ownerLine(["Tienda 3"], status({ confirmed_at: null, unchecked: 118 }), NOW)).toBe(
      "Tienda 3: aún no ha confirmado ninguno. 4 nuevos, desde hoy a las 07:40. Otros 118 no se han comparado nunca con su balanza.",
    );
    const groups = sameLists([status({ shop_id: 1 }), status({ shop_id: 2, prices: [...L, row(9, "Limón")] }), status()]);
    expect(groups.map((g) => g.map((s) => s.shop_id))).toEqual([[1, 3], [2]]);
    expect(ownerLine(["Tienda 1", "Tienda 3"], status(), NOW)).toBe("Tiendas 1 y 3: 4 sin confirmar, desde hoy a las 07:40.");
  });

  it("the copied list", () => {
    expect(copiedList(status(), NOW)).toBe(
      [
        "Precios nuevos para la balanza, martes 29 de diciembre",
        "12 Tomate Daniela: 2,15 €/kg (antes 1,95)",
        "15 Naranja: 1,45 €/kg (antes 1,65)",
        "31 Refresco de cola Demo 2 L: sigue a 1,50 €/ud. Desde 2 unidades, 1,40 € cada una (nuevo)",
        "Plátano de Canarias: 2,55 €/kg (antes 2,35)",
        "Ponlos a mano en todas las balanzas. Después toca «Ya están puestos» en la tablet.",
      ].join("\n"),
    );
    expect(tableFoot(L)).toBe("Por kilo, salvo donde pone «la unidad». Refresco de cola Demo 2 L: 3 uds son 4,20 € en la balanza y 4,30 € en la tablet.");
    expect(tableFoot([TOMATO])).toBe("Precios por kilo.");
  });

  it("the publish dialog says how many, from ten on, and no minutes", () => {
    const shops = [{ id: 1, till: true }, { id: 3, till: false }];
    expect(reachSentence(shops, "Sale", true, 9)).toMatch(/para ponerlos a mano\.$/);
    expect(reachSentence(shops, "Sale", true, 26)).toMatch(/para ponerlos a mano: 26 precios en cada balanza\.$/);
    expect(reachSentence(shops, "Sale", false, 26)).not.toContain("26");
  });

  it("never says that a scale was changed, read or sent something", () => {
    const all = [
      copiedList(status({ confirmed_at: null }), NOW),
      ownerLine(["Tienda 3"], status({ overdue: true, unchecked: 2 }), NOW),
      resumenLine("Tienda 3", status(), NOW),
      savedToast(4, true),
      offlineLine(at("08:40"), NOW),
      confirmedLine(at("09:05"), NOW, false),
      tickedLine(1, 4),
      rowName(TOMATO, []),
      newHereLine(row(9, "Kiwi", { old_price_per_kg: null }), true)!,
      doubtWords({ kind: "unticked", rows: L }, 4).question,
    ].join(" ");
    expect(all).not.toMatch(/actualiz|sincroniz|enviado a la balanza|cambiada/i);
    expect(savedToast(1, false)).toBe("Apuntado: 1 precio puesto.");
    expect(savedToast(4, true)).toBe("Apuntado: 4 precios puestos. Se envía cuando vuelva la conexión.");
    expect(offlineLine(at("08:40"), NOW)).toBe("Sin conexión: la lista es de las 08:40. Puede haber precios más nuevos.");
    // Huerta only knows that nobody here has said a price for it.
    expect(newHereLine(row(9, "Kiwi", { old_price_per_kg: null }), false)).toBeNull();
  });
});

describe("the screen stays on", () => {
  afterEach(() => vi.useRealTimers());
  const world = (refuse = false) => {
    let held = 0;
    const request = vi.fn(async () => {
      if (refuse) throw new Error("no");
      held += 1;
      return { release: async () => void (held -= 1) };
    });
    return { request, held: () => held };
  };

  it("asked for at once and when the page comes back; given back on leaving and 10 minutes after the last touch", async () => {
    vi.useFakeTimers();
    const w = world();
    const awake = keepAwake({ request: w.request, visible: () => true });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.held()).toBe(1);
    await vi.advanceTimersByTimeAsync(AWAKE_MS - 1_000);
    awake.touched();
    await vi.advanceTimersByTimeAsync(AWAKE_MS - 1_000);
    expect(w.held()).toBe(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.held()).toBe(0);
    awake.touched();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.held()).toBe(1);
    awake.visibility();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.request).toHaveBeenCalledTimes(3);
    awake.stop();
    await vi.advanceTimersByTimeAsync(0);
  });

  it("missing or refused: nothing happens", async () => {
    keepAwake({ request: null, visible: () => true }).stop();
    const w = world(true);
    const awake = keepAwake({ request: w.request, visible: () => true });
    await Promise.resolve();
    awake.stop();
    expect(w.held()).toBe(0);
  });
});
