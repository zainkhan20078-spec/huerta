import { formatCount, formatInt } from "@/lib/money";
import type { OutboxSnapshot } from "./outbox";
import type { FlushResult, SaleQueueSnapshot } from "./sale-queue";

/**
 * What the till tells the cashier about the sale queue (pure): the top-bar status, in plain
 * Spanish (the spec's "Online • Sincronizado" / "Modo Offline • Pendiente"), and the outcome of a
 * "Reintentar" in the failed-sales dialog.
 */

const SALE_WORDS = { one: "venta", other: "ventas" } as const;
/** Sales and entries together. */
const THING_WORDS = { one: "cosa", other: "cosas" } as const;
/** An entry the server has failed on this often is no longer "on its way". */
const STUCK_AFTER = 2;

export interface QueuePill {
  tone: "ok" | "warn" | "error";
  /** The whole text to show, counts included. */
  label: string;
  /** Below 1280 px, where the whole text finds no room beside the keys. It is read aloud in full all the same. */
  short?: string;
  /** Under the label. */
  hint?: string;
  /** Sales waiting (or refused), when there are any. */
  count: number | null;
  /** What tapping the pill does: `failed` the refused sales, `pending` "Por enviar". */
  action: "none" | "failed" | "pending" | "login";
  syncing: boolean;
}

const noNetwork = (s: SaleQueueSnapshot, browserOnline: boolean): boolean => !browserOnline || s.offline;

/** Sales the server answers with a fault although the network is there: those it has passed over, or all while it takes none. */
function failingSales(s: SaleQueueSnapshot, browserOnline: boolean): number {
  if (noNetwork(s, browserOnline)) return 0;
  return s.stuckCount > 0 ? s.stuckCount : s.nextRetryAt !== null && !s.syncing ? s.pendingCount : 0;
}

export function queuePill(s: SaleQueueSnapshot, browserOnline: boolean): QueuePill {
  if (s.authError) {
    const label = s.pendingCount > 0 ? `Sesión caducada: ${formatCount(s.pendingCount, SALE_WORDS)} por enviar` : "Sesión caducada";
    return { tone: "error", label, count: s.pendingCount || null, action: "login", syncing: false };
  }
  if (s.failedCount > 0) {
    return { tone: "error", label: `${formatCount(s.failedCount, SALE_WORDS)} sin enviar: revisar`, count: s.failedCount, action: "failed", syncing: false };
  }
  const failing = failingSales(s, browserOnline);
  if (failing > 0) {
    return { tone: "warn", label: `${formatCount(failing, SALE_WORDS)} sin enviar: revisar`, count: failing, action: "pending", syncing: false };
  }
  if (s.pendingCount > 0) {
    if (noNetwork(s, browserOnline)) {
      return { tone: "warn", label: `Sin conexión: ${formatCount(s.pendingCount, SALE_WORDS)} por enviar`, count: s.pendingCount, action: "none", syncing: false };
    }
    return { tone: "ok", label: "Enviando ventas", count: s.pendingCount, action: "none", syncing: true };
  }
  if (!browserOnline || s.offline) return { tone: "warn", label: "Sin conexión, nada pendiente", count: null, action: "none", syncing: false };
  return { tone: "ok", label: "En línea y al día", count: null, action: "none", syncing: false };
}

/**
 * The status of the whole tablet: sales and entries, the worst first. While only sales wait it is queuePill(),
 * word for word. `stored`: this till opens again without a network (closing/offline-note.ts), so the screen may be closed.
 */
export function tillPill(sales: SaleQueueSnapshot, entries: Pick<OutboxSnapshot, "entries" | "unreadable" | "offline" | "authError" | "nextRetryAt" | "sending">, browserOnline: boolean, stored = false): QueuePill {
  const here = entries.entries.filter((e) => e.state !== "delivered");
  if (here.length + entries.unreadable === 0) return queuePill(sales, browserOnline);

  const waiting = here.filter((e) => e.state === "held" || e.state === "pending");
  const things = sales.pendingCount + sales.failedCount + here.length;
  if (sales.authError || entries.authError) {
    return { tone: "error", label: `Sesión caducada: ${formatCount(things, THING_WORDS)} por enviar`, short: `Sesión caducada: ${formatInt(things)}`, count: things, action: "login", syncing: false };
  }
  const refused = here.filter((e) => e.state === "refused").length;
  if (refused > 0) {
    const count = refused + sales.failedCount;
    return { tone: "error", label: `${formatCount(count, THING_WORDS)} sin guardar: revisar`, short: `${formatInt(count)} sin guardar: revisar`, count, action: "pending", syncing: false };
  }
  // Refused sales are red, and stay so whatever the entries do.
  if (sales.failedCount > 0) return { ...queuePill(sales, browserOnline), action: "pending" };
  const questions = here.filter((e) => e.state === "question").length;
  if (questions > 0) {
    return { tone: "warn", label: questions === 1 ? "Falta una respuesta" : `Faltan ${formatInt(questions)} respuestas`, count: questions, action: "pending", syncing: false };
  }
  const offline = !browserOnline || sales.offline || entries.offline;
  if (offline) {
    const count = sales.pendingCount + waiting.length;
    return { tone: "warn", label: `Sin conexión: ${formatCount(count, THING_WORDS)} por enviar`, hint: stored ? "Lo apuntado está guardado en la tablet y se envía cuando vuelva la red." : "No cierres esta pantalla.", count, action: "pending", syncing: false };
  }
  const stuck = failingSales(sales, browserOnline) + waiting.filter((e) => e.attempts >= STUCK_AFTER).length + entries.unreadable;
  if (stuck > 0) return { tone: "warn", label: `${formatCount(stuck, THING_WORDS)} sin enviar: revisar`, count: stuck, action: "pending", syncing: false };
  return { tone: "ok", label: "Enviando", count: waiting.length, action: "none", syncing: true };
}

/** Under "Cobrado": what became of the sale just charged. The network matters only to one that waits, and then this agrees with the pill. */
export function chargedText(s: SaleQueueSnapshot, browserOnline: boolean): string {
  switch (s.lastSale?.fate) {
    case "sent":
      return "Venta guardada.";
    case "rejected":
      return "El servidor la ha rechazado. Toca «revisar» arriba.";
    case "waiting":
      if (s.authError) return "Se enviará cuando introduzcas el PIN.";
      return noNetwork(s, browserOnline) ? "Se enviará cuando vuelva la conexión." : "Venta guardada.";
    default:
      return ""; // discarded meanwhile
  }
}

/** What a "Reintentar" in the failed-sales dialog achieved (that retry also sends any other pending sale). */
export interface RetryReport {
  tone: "success" | "warn" | "error";
  text: string;
}

export function retryReport(r: FlushResult): RetryReport {
  if (r.stoppedBy === "auth") return { tone: "warn", text: "Sesión caducada: la venta se enviará cuando introduzcas el PIN." };
  if (r.stoppedBy === "retry") return { tone: "warn", text: "Sin conexión con el servidor: la venta queda pendiente y se enviará sola." };
  if (r.failed > 0) return { tone: "error", text: `El servidor ha vuelto a rechazar ${formatCount(r.failed, { one: "venta", other: "ventas" })}.` };
  if (r.sent > 0) return { tone: "success", text: `${formatCount(r.sent, { one: "venta enviada", other: "ventas enviadas" })} al servidor.` };
  return { tone: "success", text: "No quedaba ninguna venta por enviar." };
}
