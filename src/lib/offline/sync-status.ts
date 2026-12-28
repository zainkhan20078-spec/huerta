import { formatCount } from "@/lib/money";
import type { FlushResult, SaleQueueSnapshot } from "./sale-queue";

/**
 * What the till tells the cashier about the sale queue (pure): the top-bar status, in plain
 * Spanish (the spec's "Online • Sincronizado" / "Modo Offline • Pendiente"), and the outcome of a
 * "Reintentar" in the failed-sales dialog.
 */

const SALE_WORDS = { one: "venta", other: "ventas" } as const;

export interface QueuePill {
  tone: "ok" | "warn" | "error";
  /** The whole text to show, counts included. */
  label: string;
  /** Sales waiting (or refused), when there are any. */
  count: number | null;
  /** What tapping the pill does. */
  action: "none" | "failed" | "login";
  syncing: boolean;
}

export function queuePill(s: SaleQueueSnapshot, browserOnline: boolean): QueuePill {
  if (s.authError) {
    const label = s.pendingCount > 0 ? `Sesión caducada: ${formatCount(s.pendingCount, SALE_WORDS)} por enviar` : "Sesión caducada";
    return { tone: "error", label, count: s.pendingCount || null, action: "login", syncing: false };
  }
  if (s.failedCount > 0) {
    return { tone: "error", label: `${formatCount(s.failedCount, SALE_WORDS)} sin enviar: revisar`, count: s.failedCount, action: "failed", syncing: false };
  }
  const offline = !browserOnline || s.offline;
  if (s.pendingCount > 0) {
    if (offline || (s.nextRetryAt !== null && !s.syncing)) {
      return { tone: "warn", label: `Modo Offline • Pendiente (${s.pendingCount})`, count: s.pendingCount, action: "none", syncing: false };
    }
    return { tone: "ok", label: `Online • Sincronizando (${s.pendingCount})`, count: s.pendingCount, action: "none", syncing: true };
  }
  if (offline) return { tone: "warn", label: "Modo Offline • Sincronizado", count: null, action: "none", syncing: false };
  return { tone: "ok", label: "Online • Sincronizado", count: null, action: "none", syncing: false };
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
