"use client";

import { X } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import { formatCount, formatEur, sumEur } from "@/lib/money";
import type { Entry } from "@/lib/offline/outbox";
import { getBrowserSaleQueue } from "@/lib/offline/sale-queue";
import { saleItemTotal } from "@/lib/pos/sale-items";
import { FailedSalesList } from "../FailedSalesModal";
import { offlineNote, useTillStored } from "../closing/offline-note";
import { useTill } from "../till-context";
import { EntryQuestion } from "./EntryQuestion";
import { EntryRefusal } from "./EntryRefusal";
import { EntryRow, PendingRow } from "./EntryRow";

/** Tries after which an entry is no longer just on its way. */
const STUCK_AFTER = 2;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      <h3 className="text-lg font-bold">{title}</h3>
      {children}
    </section>
  );
}

const ROWS = "flex flex-col divide-y divide-line";

/**
 * "Por enviar": everything that is on this tablet and not on the server, the sales too; first what a person has
 * to answer, then what was refused, then what only waits. `onCorrect` opens an entry's own form, if it has one.
 */
export function PendingModal({ queue, onCorrect, onClose }: { queue: SaleQueueApi; onCorrect: (entry: Entry) => (() => void) | undefined; onClose: () => void }) {
  const { outbox, shop } = useTill();
  const top = useRef<HTMLDivElement>(null);
  const entries = outbox.all().filter((e) => e.state !== "delivered");
  const [questions, refused] = [entries.filter((e) => e.state === "question"), entries.filter((e) => e.state === "refused")];
  const waiting = entries.filter((e) => e.state === "held" || e.state === "pending");
  const stuckSales = queue.stuckCount > 0 ? getBrowserSaleQueue().unsentSales().filter((s) => s.passed) : [];
  const freshSales = queue.pendingCount - stuckSales.length;
  const { unreadable } = outbox.status;
  const offline = !queue.online || queue.offline || outbox.status.offline;
  const stored = useTillStored(shop.id, offline);
  const nothing = entries.length + unreadable + queue.pendingCount + queue.failedCount === 0;
  // The row that had the focus is gone: it goes to the beginning of the list, not to nowhere.
  const toTop = () => top.current?.focus();

  return (
    <Modal
      open
      onClose={onClose}
      title="Por enviar"
      size="lg"
      footer={
        <Button fullWidth size="lg" icon={<X className="size-6" aria-hidden />} onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <div ref={top} tabIndex={-1} className="flex flex-col gap-5 outline-none">
        <p role="status" className="text-lg text-ink-muted">
          {nothing
            ? "Nada por enviar: todo está guardado."
            : offline
              ? offlineNote(stored)
              : (freshSales > 0 && !(queue.nextRetryAt !== null && !queue.syncing)) || waiting.length > 0
                ? "Se está enviando."
                : "Está guardado en la tablet, pero todavía no en el servidor."}
        </p>
        {questions.length > 0 && (
          <Section title={questions.length === 1 ? "Falta una respuesta" : "Faltan respuestas"}>
            <ul className={ROWS}>
              {questions.map((e) => (
                <EntryRow key={e.id} entry={e}>
                  <EntryQuestion entry={e} onCorrect={onCorrect(e)} onDone={toTop} />
                </EntryRow>
              ))}
            </ul>
          </Section>
        )}
        {refused.length > 0 && (
          <Section title="No se pudo guardar">
            <ul className={ROWS}>
              {refused.map((e) => (
                <EntryRow key={e.id} entry={e}>
                  <EntryRefusal entry={e} onCorrect={onCorrect(e)} onDone={toTop} />
                </EntryRow>
              ))}
            </ul>
          </Section>
        )}
        {queue.failedCount > 0 && (
          <Section title="Ventas sin enviar">
            <FailedSalesList queue={queue} />
          </Section>
        )}
        {(waiting.length > 0 || queue.pendingCount > 0 || unreadable > 0) && (
          <Section title={offline ? "Esperando conexión" : "Esperando"}>
            <ul className={ROWS}>
              {stuckSales.map((s) => (
                <PendingRow key={s.sale_id} what={`Venta: ${formatEur(sumEur(s.request.items.map(saleItemTotal)))}`} at={s.request.sold_at}>
                  <p className="text-warn-ink">El servidor falla con esta venta. Se vuelve a intentar sola; no la cobres otra vez.</p>
                  {s.last_message && <p className="text-ink-muted">{s.last_message.replace(/ *Inténtalo de nuevo\.$/, "")}</p>}
                </PendingRow>
              ))}
              {freshSales > 0 && <PendingRow what={formatCount(freshSales, { one: "venta cobrada", other: "ventas cobradas" })} />}
              {waiting.map((e) => (
                <EntryRow key={e.id} entry={e}>
                  {e.attempts >= STUCK_AFTER && !offline && <p className="text-warn-ink">El servidor falla con este apunte. Se vuelve a intentar solo.</p>}
                </EntryRow>
              ))}
              {unreadable > 0 && (
                <PendingRow
                  what={`${formatCount(unreadable, { one: "apunte", other: "apuntes" })} de otra versión de la app: se ${unreadable === 1 ? "enviará" : "enviarán"} cuando se actualice.`}
                />
              )}
            </ul>
          </Section>
        )}
      </div>
    </Modal>
  );
}
