"use client";

import { Banknote, CreditCard, Receipt, Scale, Smartphone, Trash2, X, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/cn";
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type PaymentMethod } from "@/lib/contracts";
import { useFeatures } from "@/lib/features/client";
import { PAYMENT_FEATURE } from "@/lib/features/registry";
import { formatCount, formatEur, formatKg, formatPricePerKg } from "@/lib/money";
import type { TicketLine } from "@/lib/pos/ticket";

const PAYMENT_ICONS: Record<PaymentMethod, LucideIcon> = { cash: Banknote, card: CreditCard, bizum: Smartphone };

// Icons only on wide screens: at 1024 px the three payment options must fit the 24rem ticket column.
const PAYMENT_OPTIONS = PAYMENT_METHODS.map((m) => {
  const Icon = PAYMENT_ICONS[m];
  return { value: m, label: PAYMENT_METHOD_LABELS[m], icon: <Icon className="hidden size-6 xl:block" aria-hidden /> };
});

export interface TicketPanelProps {
  lines: readonly TicketLine[];
  total: number;
  payment: PaymentMethod;
  onPaymentChange: (method: PaymentMethod) => void;
  onRemove: (lineId: string) => void;
  onClear: () => void;
  onCheckout: () => void;
  checkingOut: boolean;
  /** Amount of the sale just charged (transient confirmation where the lines were). */
  paidAmount: number | null;
  /** Error that kept the ticket (e.g. the sale could not be stored on the device). */
  error: string | null;
  storageWarning: boolean;
  className?: string;
}

export function TicketPanel({ lines, total, payment, onPaymentChange, onRemove, onClear, onCheckout, checkingOut, paidAmount, error, storageWarning, className }: TicketPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const on = useFeatures();
  const paymentOptions = PAYMENT_OPTIONS.filter((option) => on(PAYMENT_FEATURE[option.value]));
  const empty = lines.length === 0;

  return (
    <aside aria-label="Ticket" className={cn("flex min-h-0 flex-col border-line bg-surface", className)}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-1">
        <h2 className="text-xl font-bold">
          Ticket <span className="num text-ink-muted">({lines.length})</span>
        </h2>
        <Button variant="ghost" icon={<Trash2 className="size-5" aria-hidden />} disabled={empty || checkingOut} onClick={() => setConfirmClear(true)}>
          Vaciar
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {paidAmount !== null && (
          <Notice tone="success" className="m-3" title={<span className="num text-xl">Cobrado {formatEur(paidAmount)}</span>}>
            Venta guardada. Se sincroniza automáticamente.
          </Notice>
        )}
        {empty && paidAmount === null && (
          <div className="flex h-full min-h-32 flex-col items-center justify-center gap-3 p-6 text-center text-ink-muted">
            <Scale className="size-10 shrink-0" aria-hidden />
            <p className="text-lg">Pon el producto en la balanza y toca su tarjeta.</p>
          </div>
        )}
        <ol className="divide-y divide-line">
          {lines.map((l) => (
            <li key={l.line_id} className="flex items-center gap-3 px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-semibold">{l.name}</p>
                <p className="num text-sm text-ink-muted">
                  {formatKg(l.grams)} × {formatPricePerKg(l.price_per_kg)}
                </p>
              </div>
              <p className="num shrink-0 text-xl font-bold">{formatEur(l.line_total)}</p>
              <IconButton label={`Quitar ${l.name}`} variant="secondary" icon={<X aria-hidden />} disabled={checkingOut} onClick={() => onRemove(l.line_id)} />
            </li>
          ))}
        </ol>
      </div>

      <footer className="flex flex-col gap-3 border-t border-line p-3">
        {storageWarning && (
          <Notice tone="warn">Este navegador no permite guardar ventas sin conexión: no recargues la página hasta que se sincronicen.</Notice>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-lg font-semibold text-ink-muted">Total</span>
          <span className="num text-readout font-bold">{formatEur(total)}</span>
        </div>
        <SegmentedControl<PaymentMethod> label="Forma de pago" fullWidth size="lg" value={payment} onChange={onPaymentChange} options={paymentOptions} />
        <Button variant="primary" size="xl" fullWidth icon={<Receipt className="size-7" aria-hidden />} disabled={empty} loading={checkingOut} onClick={onCheckout}>
          Cobrar
        </Button>
      </footer>

      <Modal
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="¿Vaciar el ticket?"
        footer={
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" icon={<X className="size-6" aria-hidden />} onClick={() => setConfirmClear(false)}>
              Cancelar
            </Button>
            <Button
              size="lg"
              variant="danger"
              icon={<Trash2 className="size-6" aria-hidden />}
              onClick={() => {
                setConfirmClear(false);
                onClear();
              }}
            >
              Vaciar ticket
            </Button>
          </div>
        }
      >
        <p className="text-lg">
          Se quitarán <span className="num font-bold">{formatCount(lines.length, { one: "línea", other: "líneas" })}</span> (
          <span className="num font-bold">{formatEur(total)}</span>). No se cobra nada.
        </p>
      </Modal>
    </aside>
  );
}
