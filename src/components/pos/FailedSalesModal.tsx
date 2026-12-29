"use client";

import { RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/Spinner";
import { useMutation } from "@/hooks/useMutation";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import { PAYMENT_METHOD_LABELS, type ActionResult } from "@/lib/contracts";
import { log } from "@/lib/log";
import { formatCount, formatEur, sumEur } from "@/lib/money";
import { retryReport, type RetryReport } from "@/lib/offline/sync-status";
import type { FailedSale } from "@/lib/offline/sale-store";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { formatDateMadrid, formatTimeMadrid } from "@/lib/time";

const RETRY_FAILED = "No se pudo reintentar esta venta en este dispositivo.";
const DISCARD_FAILED = "No se pudo descartar esta venta en este dispositivo.";

/** A queue operation on this device's storage (IndexedDB): a failure becomes a Spanish error, never an unhandled rejection. */
async function onDevice<T>(operation: () => Promise<T>, message: string): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (err) {
    log.warn("pos.sale_queue.device_operation_failed", {}, err);
    return { ok: false, error: { code: "STORAGE_ERROR", message } };
  }
}

function saleTotal(s: FailedSale): number {
  return sumEur(s.request.items.map(saleItemTotal));
}

type FailedSalesQueue = Pick<SaleQueueApi, "listFailed" | "retryFailed" | "discardFailed">;

/** Sales the server rejected for good, kept on this device: retry or discard each one. Mount it only while open. */
export function FailedSalesModal({ queue, onClose }: { queue: FailedSalesQueue; onClose: () => void }) {
  return (
    <Modal
      open
      onClose={onClose}
      title="Ventas sin enviar"
      size="lg"
      footer={
        <Button fullWidth size="lg" icon={<X className="size-6" aria-hidden />} onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <FailedSalesList queue={queue} />
    </Modal>
  );
}

/** The list alone: "Por enviar" shows it among the rest. */
export function FailedSalesList({ queue }: { queue: FailedSalesQueue }) {
  const { listFailed, retryFailed, discardFailed } = queue;
  const [sales, setSales] = useState<FailedSale[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
  const [report, setReport] = useState<RetryReport | null>(null);
  const retry = useMutation((saleId: string) => onDevice(() => retryFailed(saleId), RETRY_FAILED));
  const discard = useMutation((saleId: string) => onDevice(() => discardFailed(saleId), DISCARD_FAILED));
  const error = retry.error ?? discard.error;

  const reload = useCallback(
    () =>
      listFailed().then(
        (list) => {
          setSales(list);
          setLoadFailed(false);
        },
        (err: unknown) => {
          log.warn("pos.sale_queue.list_failed", {}, err);
          setLoadFailed(true);
        },
      ),
    [listFailed],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const onRetry = async (saleId: string) => {
    setBusyId(saleId);
    setReport(null);
    discard.reset();
    const outcome = await retry.run(saleId);
    if (outcome.ok) setReport(retryReport(outcome.data));
    setBusyId(null);
    await reload();
  };

  const onDiscard = async (saleId: string) => {
    if (confirmDiscard !== saleId) {
      setConfirmDiscard(saleId);
      return;
    }
    setBusyId(saleId);
    setReport(null);
    retry.reset();
    await discard.run(saleId);
    setBusyId(null);
    setConfirmDiscard(null);
    await reload();
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-ink-muted">El servidor rechazó estas ventas. Están guardadas en este dispositivo: reinténtalas o avisa al encargado.</p>
      {loadFailed && <Notice tone="error">No se pudieron leer las ventas guardadas en este dispositivo.</Notice>}
      {error && <ErrorNotice error={error} />}
      {report && <Notice tone={report.tone}>{report.text}</Notice>}
      {sales === null && !loadFailed && <Spinner label="Cargando ventas…" />}
      {sales?.length === 0 && <Notice tone="success">No hay ventas pendientes de revisar.</Notice>}
      <ul className="flex flex-col gap-3">
        {sales?.map((s) => (
          <li key={s.sale_id} className="flex flex-col gap-3 rounded-card border border-line p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-lg font-bold">
                <span className="num">{formatDateMadrid(s.request.sold_at)}</span> a las <span className="num">{formatTimeMadrid(s.request.sold_at)}</span>
              </p>
              <p className="num cartel text-2xl">{formatEur(saleTotal(s))}</p>
            </div>
            <p className="flex flex-wrap gap-x-4 text-sm text-ink-muted">
              <span className="num">{formatCount(s.request.items.length, { one: "línea", other: "líneas" })}</span> <span>{PAYMENT_METHOD_LABELS[s.request.payment_method]}</span>
            </p>
            {/* The server's code stays in its log; here only the words. */}
            <p className="font-semibold text-alert-ink">{s.error_message}</p>
            <div className="grid grid-cols-2 gap-3">
              <Button variant="primary" icon={<RotateCcw className="size-5" aria-hidden />} loading={busyId === s.sale_id && retry.pending} disabled={busyId !== null} onClick={() => void onRetry(s.sale_id)}>
                Reintentar
              </Button>
              <Button
                variant={confirmDiscard === s.sale_id ? "danger" : "secondary"}
                loading={busyId === s.sale_id && discard.pending}
                disabled={busyId !== null}
                onClick={() => void onDiscard(s.sale_id)}
              >
                {confirmDiscard === s.sale_id ? "Confirmar descarte" : "Descartar"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
