"use client";

import { Lock, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";
import { undoUnloading } from "@/app/admin/unloading/actions";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { useMutation } from "@/hooks/useMutation";
import type { DraftLineDto, UnloadingEventDto } from "@/lib/admin/types";
import { CRATE_WORDS, formatCount, formatInt } from "@/lib/money";
import { shopName, type Shop } from "@/lib/shops";
import { formatTimeMadrid } from "@/lib/time";
import { UNLOADING_SIGN_IN } from "./sign-in";

export interface CorrectUnloadingModalProps {
  line: DraftLineDto;
  shops: readonly Shop[];
  onClose: () => void;
}

/**
 * "Corregir": the line's unloading events, each unposted one deletable (two taps). The dialog
 * stays open so the owner can fix several events, so each deletion is confirmed inside it (a page
 * toast would sit under the dialog's backdrop).
 */
export function CorrectUnloadingModal({ line, shops, onClose }: CorrectUnloadingModalProps) {
  const [armedId, setArmedId] = useState<string | null>(null);
  /** The last deletion, e.g. "2 cajas quitadas de Shop 1"; cleared when the next one starts. */
  const [removed, setRemoved] = useState<string | null>(null);
  const undo = useMutation(undoUnloading);
  const events = [...line.events].reverse();

  const remove = async (ev: UnloadingEventDto) => {
    setRemoved(null);
    const outcome = await undo.run({ unloading_event_id: ev.id });
    setArmedId(null);
    if (outcome.ok) setRemoved(`${formatCount(ev.confirmed_crates, { one: "caja quitada", other: "cajas quitadas" })} de ${shopName(shops, ev.shop_id)}`);
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!undo.pending}
      size="lg"
      title={`Corregir descargas de ${line.product_name}`}
      footer={
        <Button variant="secondary" size="lg" fullWidth disabled={undo.pending} onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {undo.error && <ErrorNotice error={undo.error} signInHref={UNLOADING_SIGN_IN} />}
        {removed !== null && (
          <Notice tone="success">
            <span className="num">{removed}</span>
          </Notice>
        )}
        {events.length === 0 ? (
          <p className="text-ink-muted">Esta línea no tiene descargas.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {events.map((ev) => (
              <li key={ev.id} className="flex flex-col gap-3 rounded-card border border-line p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-lg font-bold">
                    <span className="num">{formatCount(ev.confirmed_crates, CRATE_WORDS)}</span> en {shopName(shops, ev.shop_id)}
                  </p>
                  <p className="num text-sm text-ink-muted">
                    A las {formatTimeMadrid(ev.created_at)}
                    {ev.ai_detected_crates !== null ? `, la IA contó ${formatInt(ev.ai_detected_crates)}` : ", a mano"}
                  </p>
                </div>
                {ev.posted ? (
                  <p className="inline-flex min-h-16 items-center gap-2 text-sm font-semibold text-ink-muted">
                    <Lock className="size-5" aria-hidden />
                    Ya en inventario
                  </p>
                ) : armedId === ev.id ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" disabled={undo.pending} onClick={() => setArmedId(null)}>
                      No
                    </Button>
                    <Button variant="danger" icon={<Trash2 className="size-5" aria-hidden />} loading={undo.pending} onClick={() => remove(ev)}>
                      Sí, deshacer
                    </Button>
                  </div>
                ) : (
                  <Button variant="secondary" size="lg" icon={<Undo2 className="size-6" aria-hidden />} disabled={undo.pending} onClick={() => setArmedId(ev.id)}>
                    Deshacer
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
