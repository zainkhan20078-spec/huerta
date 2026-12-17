import { formatCount } from "@/lib/money";
import type { FlushResult, SaleQueueSnapshot } from "./sale-queue";

/**
 * What the till tells the cashier about the sale queue (pure): the status pill with the
 * spec's labels ("Online • Sincronizado", "Modo Offline • Pendiente") and the outcome of a
 * "Reintentar" in the failed-sales dialog.
 */

export interface QueuePill {
  tone: "ok" | "warn" | "error";
  label: string;
  count: number | null;
  /** What tapping the pill does. */
  action: "none" | "failed" | "login";
  syncing: boolean;
}

export function queuePill(s: SaleQueueSnapshot, browserOnline: boolean): QueuePill {
  if (s.authError) return { tone: "error", label: "Sesión caducada", count: s.pendingCount || null, action: "login", syncing: false };
  if (s.failedCount > 0) return { tone: "error", label: "Error de sincronización", count: s.failedCount, action: "failed", syncing: false };
  const offline = !browserOnline || s.offline;
  if (s.pendingCount > 0) {
    if (offline || (s.nextRetryAt !== null && !s.syncing)) {
      return { tone: "warn", label: "Modo Offline • Pendiente", count: s.pendingCount, action: "none", syncing: false };
    }
    return { tone: "ok", label: "Online • Sincronizando", count: s.pendingCount, action: "none", syncing: true };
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
