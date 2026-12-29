"use client";

import { closeLeftovers } from "@/app/admin/unloading/actions";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { useMutation } from "@/hooks/useMutation";
import { crateSplit, remainingCrates } from "@/lib/admin/drafts";
import { keepTogether } from "@/lib/admin/figures";
import { dayWords } from "@/lib/admin/last-purchase";
import type { DraftLineDto, LeftoverReason } from "@/lib/admin/types";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { madridToday } from "@/lib/time";
import { UNLOADING_SIGN_IN } from "./sign-in";

const REASONS: ReadonlyArray<{ reason: LeftoverReason; key: string; means: string }> = [
  { reason: "not_arrived", key: "No llegó", means: "La pediste y el proveedor no la trajo." },
  { reason: "entry_error", key: "Error al apuntar", means: "La factura no traía tantas." },
];

/** One line with crates that never got unloaded: why they are taken off the list. */
export function LeftoverModal({ line, shops, onClose, onDone }: { line: DraftLineDto; shops: readonly Shop[]; onClose: () => void; onDone: (message: string) => void }) {
  const close = useMutation(closeLeftovers);
  const left = remainingCrates(line);
  const unloaded = line.crates_unloaded > 0 ? ` Ya en tiendas: ${crateSplit({ ...line, crates_bought: line.crates_unloaded }, shops)}.` : "";
  const supplier = line.supplier_name ? `De ${line.supplier_name}, ` : "De ";

  const take = async (reason: LeftoverReason) => {
    const outcome = await close.run({ invoice_line_ids: [line.invoice_line_id], reason });
    if (outcome.ok) onDone(`${line.product_name}, fuera de la lista`);
  };

  return (
    <Modal
      open
      size="lg"
      dismissible={!close.pending}
      onClose={onClose}
      title={`${line.product_name}: ${formatCount(left, CRATE_WORDS)} sin descargar`}
      footer={
        <div className="flex sm:justify-end">
          <Button size="lg" disabled={close.pending} onClick={onClose} className="max-sm:w-full">
            Cancelar
          </Button>
        </div>
      }
    >
      <div className="num flex flex-col gap-4">
        <p>
          {keepTogether(`${supplier}factura ${line.invoice_number ? `${line.invoice_number}, ` : ""}del ${dayWords(line.invoice_date, madridToday())}.${unloaded}`)}
        </p>
        <h3 className="text-xl font-bold">{left === 1 ? "¿Qué pasó con esta caja?" : "¿Qué pasó con estas cajas?"}</h3>
        {close.error && <ErrorNotice error={close.error} signInHref={UNLOADING_SIGN_IN} />}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {REASONS.map(({ reason, key, means }) => (
            <div key={reason} className="flex flex-col gap-1">
              <Button size="xl" fullWidth disabled={close.pending} onClick={() => take(reason)}>
                {key}
              </Button>
              <p className="text-sm text-ink-muted">{means}</p>
            </div>
          ))}
        </div>
        <p className="text-ink-muted">Sale de la lista. El stock no cambia. Si aún está en la furgoneta, usa «Escanear cajas».</p>
      </div>
    </Modal>
  );
}
