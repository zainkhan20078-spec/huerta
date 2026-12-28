"use client";

import { Banknote, CreditCard, Receipt, Scale, Smartphone, Trash2, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useOnline } from "@/hooks/useSaleQueue";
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

const LINE_WORDS = { one: "línea", other: "líneas" } as const;

/** The line just added (on phones, the summary key) stays green for about a second. */
function highlight(element: Element | null | undefined): void {
  const soft = "var(--color-primary-soft)";
  element?.animate?.(
    [
      { backgroundColor: soft, offset: 0 },
      { backgroundColor: soft, offset: 0.75 },
    ],
    { duration: 1000 },
  );
}

function TicketRow({ line, disabled, onRemove }: { line: TicketLine; disabled: boolean; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-2 py-0.5 pr-2 pl-4">
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg font-semibold">{line.name}</p>
        <p className="num text-sm text-ink-muted">
          {formatKg(line.grams)} × {formatPricePerKg(line.price_per_kg)}
        </p>
      </div>
      <p className="num cartel shrink-0 text-2xl">{formatEur(line.line_total)}</p>
      <IconButton label={`Quitar ${line.name}`} icon={<X className="text-ink-muted" aria-hidden />} disabled={disabled} onClick={onRemove} />
    </li>
  );
}

export interface TicketPanelProps {
  lines: readonly TicketLine[];
  total: number;
  payment: PaymentMethod;
  onPaymentChange: (method: PaymentMethod) => void;
  onRemove: (lineId: string) => void;
  onClear: () => void;
  onCheckout: () => void;
  checkingOut: boolean;
  /** Amount of the sale just charged (transient confirmation in the total row). */
  paidAmount: number | null;
  /** Error that kept the ticket (e.g. the sale could not be stored on the device). */
  error: string | null;
  storageWarning: boolean;
  className?: string;
  /** A Toast with placement "ticket-header", drawn over the header from lg. */
  toast?: ReactNode;
}

/**
 * The customer's ticket. From sm up: header, lines, total, payment and "Cobrar". Phones show only
 * payment, the total ("4 líneas", which opens the lines) and "Cobrar", so the products get the screen.
 */
export function TicketPanel({ lines, total, payment, onPaymentChange, onRemove, onClear, onCheckout, checkingOut, paidAmount, error, storageWarning, className, toast }: TicketPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [linesOpen, setLinesOpen] = useState(false);
  const online = useOnline();
  const on = useFeatures();
  const paymentOptions = PAYMENT_OPTIONS.filter((option) => on(PAYMENT_FEATURE[option.value]));
  const listRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  /** The phone-only key over the total; it has no box from sm up. */
  const openLinesRef = useRef<HTMLButtonElement>(null);
  const previousCount = useRef<number | null>(null);
  const empty = lines.length === 0;
  // "Cobrado" until the next ticket has its first line.
  const paid = empty ? paidAmount : null;
  const lineCount = formatCount(lines.length, LINE_WORDS);
  const savedText = online ? "Venta guardada." : "Se enviará cuando vuelva la conexión.";

  // The newest line is always in view. The scroll is instant, so no time is lost.
  useEffect(() => {
    const before = previousCount.current;
    previousCount.current = lines.length;
    const list = listRef.current;
    const grew = before !== null && lines.length > before;
    if (list && (before === null || grew)) list.scrollTo({ top: list.scrollHeight });
    if (!grew) return;
    highlight(list?.querySelector("li:last-child"));
    // On phones the list is hidden, so the total key shows the line arrived.
    if (openLinesRef.current?.offsetParent) highlight(summaryRef.current);
  }, [lines.length]);

  const vaciar = () => {
    setLinesOpen(false);
    setConfirmClear(true);
  };

  return (
    <aside aria-label="Ticket" className={cn("flex min-h-0 flex-col border-line bg-surface", className)}>
      <div className="relative">
        <header className="flex min-h-16 items-center justify-between gap-2 border-b border-line px-4 max-sm:hidden">
          <h2 className="text-xl font-bold">
            Ticket <span className="num text-ink-muted">({lines.length})</span>
          </h2>
          <Button variant="ghost" icon={<Trash2 className="size-5" aria-hidden />} disabled={empty || checkingOut} onClick={vaciar}>
            Vaciar
          </Button>
        </header>
        {toast}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto max-sm:hidden">
        {empty && paid === null && (
          <div className="flex h-full min-h-32 flex-col items-center justify-center gap-3 p-6 text-center text-ink-muted">
            <Scale className="size-10 shrink-0" aria-hidden />
            <p className="text-lg">Pon el producto en la balanza y toca su tarjeta.</p>
          </div>
        )}
        <ol className="divide-y divide-line">
          {lines.map((l) => (
            <TicketRow key={l.line_id} line={l} disabled={checkingOut} onRemove={() => onRemove(l.line_id)} />
          ))}
        </ol>
      </div>

      <footer className="flex flex-col gap-2 border-t border-line p-3 max-sm:grid max-sm:grid-cols-2 max-sm:p-2">
        {storageWarning && (
          <div className="max-sm:col-span-2 sm:order-first">
            <Notice tone="warn">Este navegador no permite guardar ventas sin conexión: no recargues la página hasta que se sincronicen.</Notice>
          </div>
        )}
        {error && (
          <div className="max-sm:col-span-2 sm:order-first">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <SegmentedControl<PaymentMethod> label="Forma de pago" fullWidth size="lg" value={payment} onChange={onPaymentChange} options={paymentOptions} className="max-sm:col-span-2" />
        {/* The total: a row above the payment keys, or on phones a key beside "Cobrar" that opens the lines. */}
        <div
          ref={summaryRef}
          className="relative max-sm:flex max-sm:flex-col max-sm:justify-center max-sm:rounded-key max-sm:border max-sm:border-line max-sm:px-3 max-sm:shadow-key sm:order-first"
        >
          <p className="flex items-baseline justify-between gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-0">
            {paid !== null ? (
              <span className="text-lg font-semibold text-ink-muted max-sm:text-sm">Cobrado</span>
            ) : (
              <span className="text-lg font-semibold text-ink-muted max-sm:hidden">Total</span>
            )}
            {paid === null && <span className="text-sm font-semibold text-ink-muted sm:hidden">{lineCount}</span>}{" "}
            <span className={cn("num cartel text-readout max-sm:text-3xl max-sm:leading-none", paid !== null && "text-primary")}>{formatEur(paid ?? total)}</span>
          </p>
          {paid !== null && <p className="text-right text-sm text-ink-muted max-sm:hidden">{savedText}</p>}
          <button
            ref={openLinesRef}
            type="button"
            aria-label={`Ver el ticket: ${lineCount}, ${formatEur(total)}`}
            disabled={empty}
            onClick={() => setLinesOpen(true)}
            className="absolute inset-0 rounded-key active:bg-ink/5 sm:hidden"
          />
        </div>
        <Button variant="primary" size="xl" fullWidth icon={<Receipt className="size-7" aria-hidden />} disabled={empty} loading={checkingOut} onClick={onCheckout}>
          Cobrar
        </Button>
      </footer>
      <p role="status" className="sr-only">
        {paid !== null ? `Venta cobrada: ${formatEur(paid)}. ${savedText}` : ""}
      </p>

      {/* Phones only: the lines the footer's total key opens. */}
      <Modal
        open={linesOpen && !empty}
        onClose={() => setLinesOpen(false)}
        title={`Ticket (${lines.length})`}
        footer={
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" icon={<Trash2 className="size-6" aria-hidden />} disabled={checkingOut} onClick={vaciar}>
              Vaciar
            </Button>
            <Button size="lg" icon={<X className="size-6" aria-hidden />} onClick={() => setLinesOpen(false)}>
              Cerrar
            </Button>
          </div>
        }
      >
        <ol className="-mx-5 -mt-4 divide-y divide-line border-b border-line">
          {lines.map((l) => (
            <TicketRow
              key={l.line_id}
              line={l}
              disabled={checkingOut}
              onRemove={() => {
                // Closing with the last line: the next line added must not reopen this sheet.
                if (lines.length === 1) setLinesOpen(false);
                onRemove(l.line_id);
              }}
            />
          ))}
        </ol>
        <p className="flex items-baseline justify-between gap-3 pt-3">
          <span className="text-lg font-semibold text-ink-muted">Total</span> <span className="num cartel text-3xl">{formatEur(total)}</span>
        </p>
      </Modal>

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
          Se quitarán <span className="num font-bold">{lineCount}</span> (<span className="num font-bold">{formatEur(total)}</span>). No se cobra nada.
        </p>
      </Modal>
    </aside>
  );
}
