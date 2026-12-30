import { describe, expect, it } from "vitest";
import { EMPTY_OUTBOX, type Entry, type OutboxSnapshot } from "@/lib/offline/outbox";
import { INITIAL_QUEUE_SNAPSHOT, type SaleQueueSnapshot } from "@/lib/offline/sale-queue";
import { queuePill, tillPill } from "@/lib/offline/sync-status";
import { mendOf, removeQuestion, whenText } from "@/lib/pos/pending-words";
import { PRODUCT, uuid } from "../support/till-world";

const entry = (n: number, state: Entry["state"], more: Partial<Entry> = {}): Entry => ({
  id: uuid(n), seq: n, state, attempts: 0,
  label: { title: "Merma", detail: "Kiwi, 0,900 kg" },
  event: { event_id: uuid(n), shop_id: 1, day: "2026-12-28", occurred_at: "2026-12-28T19:50:00.000Z", kind: "waste", payload: { product_id: PRODUCT, grams: 900, entry: "typed" } },
  ...more,
});
const sales = (more: Partial<SaleQueueSnapshot> = {}): SaleQueueSnapshot => ({ ...INITIAL_QUEUE_SNAPSHOT, ...more });
const outbox = (entries: Entry[], more: Partial<OutboxSnapshot> = {}): OutboxSnapshot => ({ ...EMPTY_OUTBOX, entries, ...more });
const said = (s: SaleQueueSnapshot, o: OutboxSnapshot, online = true) => {
  const { tone, label, action } = tillPill(s, o, online);
  return [tone, label, action];
};

describe("the one status of the till", () => {
  it("with sales alone it is word for word what it was", () => {
    for (const s of [sales(), sales({ pendingCount: 2 }), sales({ pendingCount: 2, offline: true }), sales({ failedCount: 1 }), sales({ authError: true, pendingCount: 1 }), sales({ pendingCount: 1, nextRetryAt: 5 })]) {
      for (const online of [true, false]) expect(tillPill(s, outbox([entry(1, "delivered")]), online)).toEqual(queuePill(s, online));
    }
  });

  it("a sale the server fails on is named, and opens the list; without a network that comes first", () => {
    expect(said(sales({ pendingCount: 2, stuckCount: 1 }), outbox([]))).toEqual(["warn", "1 venta sin enviar: revisar", "pending"]);
    // The only sale there is, and the server faults at it: the network works.
    const alone = sales({ pendingCount: 1, nextRetryAt: 5 });
    expect(said(alone, outbox([]))).toEqual(["warn", "1 venta sin enviar: revisar", "pending"]);
    expect(said(alone, outbox([]), false)).toEqual(["warn", "Sin conexión: 1 venta por enviar", "none"]);
    expect(said({ ...alone, syncing: true }, outbox([]))).toEqual(["ok", "Enviando ventas", "none"]);
    expect(said(alone, outbox([entry(1, "pending")]))).toEqual(["warn", "1 cosa sin enviar: revisar", "pending"]);
    expect(said(sales({ pendingCount: 2, stuckCount: 1, offline: true }), outbox([]))).toEqual(["warn", "Sin conexión: 2 ventas por enviar", "none"]);
  });

  it("counts sales and entries together, the worst first", () => {
    const four = outbox([entry(1, "pending"), entry(2, "held")]);
    expect(said(sales({ pendingCount: 2 }), four, false)).toEqual(["warn", "Sin conexión: 4 cosas por enviar", "pending"]);
    expect(tillPill(sales(), four, false).hint).toBe("No cierres esta pantalla.");
    // The till's page is on the tablet: it opens again without a network.
    expect(tillPill(sales(), four, false, true).hint).toBe("Lo apuntado está guardado en la tablet y se envía cuando vuelva la red.");
    expect(said(sales(), outbox([entry(1, "pending")], { offline: true }))[1]).toBe("Sin conexión: 1 cosa por enviar");
    expect(said(sales({ pendingCount: 1 }), four)).toEqual(["ok", "Enviando", "none"]);
    expect(said(sales(), outbox([entry(1, "question"), entry(2, "pending")]), false)).toEqual(["warn", "Falta una respuesta", "pending"]);
    expect(said(sales(), outbox([entry(1, "question"), entry(2, "question")]))[1]).toBe("Faltan 2 respuestas");
    expect(said(sales({ failedCount: 1 }), outbox([entry(1, "refused"), entry(2, "question")]))).toEqual(["error", "2 cosas sin guardar: revisar", "pending"]);
    expect(said(sales({ failedCount: 1 }), four)).toEqual(["error", "1 venta sin enviar: revisar", "pending"]);
    expect(said(sales({ pendingCount: 1 }), outbox([entry(1, "refused")], { authError: true }))).toEqual(["error", "Sesión caducada: 2 cosas por enviar", "login"]);
    expect(said(sales(), outbox([entry(1, "pending", { attempts: 2 })]))).toEqual(["warn", "1 cosa sin enviar: revisar", "pending"]);
    expect(said(sales(), outbox([], { unreadable: 1 }))).toEqual(["warn", "1 cosa sin enviar: revisar", "pending"]);
  });
});

describe("«Por enviar»", () => {
  it("says when, by the shop's day", () => {
    const now = new Date("2026-12-28T20:30:00Z");
    expect(whenText(new Date("2026-12-28T20:12:00Z"), now)).toBe("hoy a las 21:12");
    expect(whenText(new Date("2026-12-27T19:50:00Z"), now)).toBe("ayer a las 20:50");
    expect(whenText(new Date("2026-12-26T19:50:00Z"), now)).toBe("el 26/12 a las 20:50");
  });

  it("asks before it takes an entry away, and offers only what can help", () => {
    expect(removeQuestion(entry(1, "refused"))).toEqual({ question: "¿Quitar esto?", text: "0,900 kg de Kiwi no se descuentan del stock." });
    const refused = (status: number, code: string) => mendOf(entry(1, "refused", { refusal: { status, code, message: "" } }));
    expect([refused(403, "FEATURE_OFF"), refused(422, "ENTRY_DAY_NOT_ALLOWED"), refused(409, "EVENT_ID_CONFLICT")]).toEqual(["retry", "correct", null]);
  });
});
