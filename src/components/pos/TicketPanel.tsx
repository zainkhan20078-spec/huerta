"use client";

import { Banknote, CreditCard, Minus, Plus, ReceiptEuro, Smartphone, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { STORING_SALE, useSlow } from "@/hooks/useSlow";
import { cn } from "@/lib/cn";
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type PaymentMethod } from "@/lib/contracts";
import { useFeatures } from "@/lib/features/client";
import { PAYMENT_FEATURE } from "@/lib/features/registry";
import { formatCount, formatEur, formatKg, formatPricePerKg, UNIT_WORDS } from "@/lib/money";
import { lineOfferText } from "@/lib/offer-text";
import { isUnitLine, MAX_LINE_UNITS, type TicketLine, type UnitLine, type WeighedLine } from "@/lib/pos/ticket";

const PAYMENT_ICONS: Record<PaymentMethod, LucideIcon> = { cash: Banknote, card: CreditCard, bizum: Smartphone };

// Icons only on wide screens: at 1024 px the three payment options must fit the 24rem ticket column.
const PAYMENT_OPTIONS = PAYMENT_METHODS.map((m) => {
  const Icon = PAYMENT_ICONS[m];
  return { value: m, label: PAYMENT_METHOD_LABELS[m], icon: <Icon className="hidden size-6 xl:block" aria-hidden /> };
});

const PAID_WORDS: Record<PaymentMethod, string> = { cash: "en efectivo", card: "con tarjeta", bizum: "por Bizum" };
const LINE_WORDS = { one: "línea", other: "líneas" } as const;

/**
 * Keeps the line last added or changed whole in the list while the list or its room changes size: a bar that appears above
 * it, a total that takes a second line, a font that arrives. Who has scrolled away by hand to look at an older line stays
 * there, until something is added or they scroll back to it.
 */
function useKeptInView(listRef: RefObject<HTMLDivElement | null>): { showLine: (lineId: string) => Element | null } {
  const kept = useRef<{ lineId: string | null; follow: boolean; byHand: boolean }>({ lineId: null, follow: true, byHand: false });
  const row = useCallback(() => (kept.current.lineId === null ? null : (listRef.current?.querySelector(`li[data-line="${kept.current.lineId}"]`) ?? null)), [listRef]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const hand = () => {
      kept.current.byHand = true;
    };
    // Only a scroll of their own says where they want to be: the browser scrolls as well when the list changes size.
    const scrolled = () => {
      const line = row();
      if (!kept.current.byHand || !line) return;
      const [box, around] = [line.getBoundingClientRect(), list.getBoundingClientRect()];
      kept.current.follow = box.top >= around.top - 1 && box.bottom <= around.bottom + 1;
    };
    const HANDS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const type of HANDS) list.addEventListener(type, hand, { passive: true });
    list.addEventListener("scroll", scrolled, { passive: true });
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (kept.current.follow) row()?.scrollIntoView({ block: "nearest" });
    });
    // The room, and what is in it.
    for (const box of [list, list.querySelector("ol")]) if (box) sizes?.observe(box);
    return () => {
      for (const type of HANDS) list.removeEventListener(type, hand);
      list.removeEventListener("scroll", scrolled);
      sizes?.disconnect();
    };
  }, [listRef, row]);

  const showLine = useCallback(
    (lineId: string) => {
      kept.current = { lineId, follow: true, byHand: false };
      const line = row();
      line?.scrollIntoView({ block: "nearest" });
      return line;
    },
    [row],
  );
  return { showLine };
}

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

/**
 * × on the left, then the whole name over its weight, then the amount: every amount, the total
 * and "Cobrar" end on one edge.
 */
function TicketRow({ line, disabled, onRemove }: { line: WeighedLine; disabled: boolean; onRemove: () => void }) {
  return (
    <li data-line={line.line_id} className="flex items-center gap-1 py-1 pr-4">
      <IconButton label={`Quitar ${line.name}`} icon={<X className="text-ink-muted" aria-hidden />} disabled={disabled} onClick={onRemove} />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold hyphens-auto wrap-break-word">{line.name}</p>
        <p className="num text-base text-ink-muted">
          {formatKg(line.grams)} × {formatPricePerKg(line.price_per_kg)}
        </p>
      </div>
      <p className="num cartel shrink-0 pl-2 text-2xl">{formatEur(line.line_total)}</p>
    </li>
  );
}

const UNIT_KEY =
  "inline-flex size-16 shrink-0 items-center justify-center rounded-key border border-line bg-surface text-ink shadow-key active:scale-[0.98] active:shadow-none disabled:opacity-40";

/**
 * Packaged goods: the name and the amount on the edges of the weighed lines, and under them one unit less, how many, one more,
 * and what the amount is made of. With one unit left the first key takes the line off.
 */
function UnitRow({ line, disabled, onLess, onMore }: { line: UnitLine; disabled: boolean; onLess: () => void; onMore: () => void }) {
  const last = line.units === 1;
  return (
    <li data-line={line.line_id} className="flex flex-col gap-1 py-1 pr-4 snug:gap-0 snug:py-0.5">
      <div className="flex items-baseline gap-1 pl-17">
        <p className="min-w-0 flex-1 text-lg font-semibold hyphens-auto wrap-break-word">{line.name}</p>
        <p className="num cartel shrink-0 pl-2 text-2xl">{formatEur(line.line_total)}</p>
      </div>
      <div className="flex items-center gap-1 pl-1">
        <button type="button" aria-label={last ? `Quitar ${line.name}` : `Quitar una unidad de ${line.name}`} disabled={disabled} onClick={onLess} className={UNIT_KEY}>
          {last ? <X className="size-7 text-ink-muted" aria-hidden /> : <Minus className="size-7" aria-hidden />}
        </button>
        <p className="num w-16 shrink-0 text-center text-lg font-bold whitespace-nowrap">{formatCount(line.units, UNIT_WORDS)}</p>
        <button type="button" aria-label={`Añadir una unidad de ${line.name}`} disabled={disabled || line.units >= MAX_LINE_UNITS} onClick={onMore} className={UNIT_KEY}>
          <Plus className="size-7" aria-hidden />
        </button>
        <p className="num min-w-0 flex-1 pl-2 text-base leading-5 text-ink-muted">{lineOfferText(line.units, line.unit_price, line.offer)}</p>
      </div>
    </li>
  );
}

export interface TicketPanelProps {
  lines: readonly TicketLine[];
  /** "+" and "−" on a line of packaged goods. */
  onMore: (line: UnitLine) => void;
  onLess: (lineId: string) => void;
  /** Merma: with nothing on the ticket there is nothing to charge, and the panel says what is done there instead. */
  waste?: boolean;
  /** The "Envasados" tab is open: an empty ticket says that nothing is weighed there. */
  unitsTab?: boolean;
  total: number;
  payment: PaymentMethod;
  onPaymentChange: (method: PaymentMethod) => void;
  onRemove: (lineId: string) => void;
  onClear: () => void;
  onCheckout: () => void;
  checkingOut: boolean;
  /** Amount of the sale just charged (transient confirmation in the total row). */
  paidAmount: number | null;
  /** And how it was paid. */
  paidMethod?: PaymentMethod | null;
  /** What became of that sale (chargedText). */
  savedText: string;
  /** Error that kept the ticket (e.g. the sale could not be stored on the device). */
  error: string | null;
  storageWarning: boolean;
  className?: string;
  /** A Toast with placement "ticket-header", drawn over the header from lg. */
  toast?: ReactNode;
}

/**
 * The customer's ticket. In a roomy window: header, lines, total, payment and "Cobrar". Compact
 * (a phone, or under 600 px high) shows only payment, the total ("4 líneas", which opens the lines)
 * and "Cobrar", so the products get the screen.
 */
export function TicketPanel({ lines, onMore, onLess, waste = false, paidMethod = null, unitsTab = false, total, payment, onPaymentChange, onRemove, onClear, onCheckout, checkingOut, paidAmount, savedText, error, storageWarning, className, toast }: TicketPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [linesOpen, setLinesOpen] = useState(false);
  const on = useFeatures();
  const paymentOptions = PAYMENT_OPTIONS.filter((option) => on(PAYMENT_FEATURE[option.value]));
  const listRef = useRef<HTMLDivElement>(null);
  const { showLine } = useKeptInView(listRef);
  const slow = useSlow(checkingOut);
  const summaryRef = useRef<HTMLDivElement>(null);
  /** The phone-only key over the total; it has no box from sm up. */
  const openLinesRef = useRef<HTMLButtonElement>(null);
  /** Each line as it was last drawn: its units, 0 for a weighed one. */
  const drawn = useRef<ReadonlyMap<string, number> | null>(null);
  /** The last change to a unit line, for those who do not see it. */
  const [said, setSaid] = useState("");
  const empty = lines.length === 0;
  // "Cobrado" until the next ticket has its first line.
  const paid = empty ? paidAmount : null;
  const lineCount = formatCount(lines.length, LINE_WORDS);
  // The demo's how-to on an empty ticket. Compact, it stands where the total would (0,00 € says
  // nothing yet), so no product loses room.
  const wasting = waste && empty && paid === null;
  const howTo = process.env.PUBLIC_DEMO === "1" && empty && paid === null && !waste;
  // And after a sale, where to go to see it counted (InEnglish shows nothing in a shop).
  const whatNext = paid !== null && <InEnglish>Saved. Next: tap Home, then “Cierre del día” (close the day).</InEnglish>;

  // The line that changed is always in view and green for a moment. The scroll is instant, so no time is lost.
  useEffect(() => {
    const before = drawn.current;
    drawn.current = new Map(lines.map((l) => [l.line_id, isUnitLine(l) ? l.units : 0]));
    if (before === null) {
      const last = lines.at(-1);
      if (last) showLine(last.line_id);
      return;
    }
    const changed = lines.find((l) => !before.has(l.line_id) || (isUnitLine(l) && before.get(l.line_id) !== l.units));
    if (!changed) return;
    const row = showLine(changed.line_id);
    // Units taken back are not lit: only what arrived.
    const arrived = !before.has(changed.line_id) || (isUnitLine(changed) && changed.units > (before.get(changed.line_id) ?? 0));
    if (isUnitLine(changed)) setSaid(`${changed.name}: ${formatCount(changed.units, UNIT_WORDS)}, ${formatEur(changed.line_total)}`);
    if (!arrived) return;
    highlight(row);
    // On phones the list is hidden, so the total key shows the line arrived.
    if (openLinesRef.current?.offsetParent) highlight(summaryRef.current);
  }, [lines, showLine]);

  const vaciar = () => {
    setLinesOpen(false);
    setConfirmClear(true);
  };

  return (
    <aside aria-label="Ticket" className={cn("flex min-h-0 flex-col border-line bg-surface", className)}>
      <div className="relative">
        <header className="flex min-h-16 items-center justify-between gap-2 border-b border-line px-4 compact:hidden">
          <h2 className="text-xl font-bold">
            Ticket <span className="num text-ink-muted">({lines.length})</span>
          </h2>
          <Button variant="ghost" disabled={empty || checkingOut} onClick={vaciar} className="-mr-3">
            Vaciar
          </Button>
        </header>
        {toast}
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain compact:hidden">
        {wasting && (
          <div className="px-4 py-3">
            <p className="text-lg text-ink-muted">Merma: aquí no se cobra nada. Toca lo que vas a tirar.</p>
            <InEnglish>Waste: nothing is charged here.</InEnglish>
          </div>
        )}
        {empty && paid === null && !wasting && (
          <div className="px-4 py-3">
            <p className="text-lg text-ink-muted">{unitsTab ? "Toca el producto: cada toque es una unidad. Aquí no se pesa nada." : "Pon el producto en la balanza y toca su tarjeta."}</p>
            <InEnglish>{unitsTab ? "One tap, one unit. Then Cobrar (charge)." : "Tap a weight, then a product, then Cobrar (charge)."}</InEnglish>
          </div>
        )}
        {whatNext && <div className="px-4 py-3">{whatNext}</div>}
        <ol className="divide-y divide-line">
          {lines.map((l) =>
            isUnitLine(l) ? (
              <UnitRow key={l.line_id} line={l} disabled={checkingOut} onLess={() => onLess(l.line_id)} onMore={() => onMore(l)} />
            ) : (
              <TicketRow key={l.line_id} line={l} disabled={checkingOut} onRemove={() => onRemove(l.line_id)} />
            ),
          )}
        </ol>
      </div>

      <footer hidden={wasting} className={cn(wasting && "!hidden", "flex flex-col gap-2 border-t border-line px-4 py-3 compact:grid compact:gap-1 compact:p-1 max-sm:grid-cols-2 short:sm:grid-cols-[2fr_1fr_1fr] low:grid-cols-[2fr_1fr_1fr] snug:grid snug:grid-cols-2 snug:gap-1 snug:px-4 snug:pt-2 snug:pb-3")}>
        {storageWarning && (
          <div className="compact:col-span-full roomy:order-first">
            <Notice tone="warn">Este navegador no permite guardar ventas sin conexión: no recargues la página hasta que se sincronicen.</Notice>
          </div>
        )}
        {slow && (
          <div className="compact:col-span-full snug:col-span-full roomy:order-first">
            <Notice tone="warn">{STORING_SALE}</Notice>
          </div>
        )}
        {error && (
          <div className="compact:col-span-full roomy:order-first">
            <Notice tone="error">{error}</Notice>
          </div>
        )}
        <SegmentedControl<PaymentMethod> label="Forma de pago" fullWidth size="lg" value={payment} onChange={onPaymentChange} options={paymentOptions} className="max-sm:col-span-2 low:col-span-1 snug:col-span-2" />
        {/* The total: a row above the payment keys, or when compact a key beside "Cobrar" that opens the lines. */}
        <div
          ref={summaryRef}
          className="relative compact:flex compact:flex-col compact:justify-center compact:rounded-key compact:border compact:border-line compact:px-3 compact:shadow-key roomy:order-first snug:order-none snug:flex snug:flex-col snug:justify-center snug:px-1"
        >
          {howTo && <InEnglish className="leading-5 roomy:hidden">Tap a weight, then a product, then Cobrar (charge).</InEnglish>}
          <p className={cn("flex items-baseline justify-between gap-3 compact:flex-col compact:items-start compact:gap-0", howTo && "compact:hidden", "snug:flex-col snug:items-start snug:gap-0", paid !== null && "flex-wrap justify-start gap-x-1 compact:flex-row compact:gap-x-1 snug:flex-row snug:gap-x-1")}>
            {paid !== null ? (
              <span className="text-lg font-semibold text-ink-muted compact:text-sm snug:text-sm">Cobrado</span>
            ) : (
              <span className="text-lg font-semibold text-ink-muted compact:hidden">Total</span>
            )}
            {paid === null && <span className="text-sm font-semibold text-ink-muted roomy:hidden">{lineCount}</span>}{" "}
            <span className={cn("num cartel text-readout compact:text-3xl compact:leading-none snug:text-3xl snug:leading-none", paid !== null && "order-2 ml-auto text-primary compact:ml-0 compact:basis-full snug:ml-0 snug:basis-full")}>{formatEur(paid ?? total)}</span>
            {/* Written after the amount, shown before it: what was charged still reads "Cobrado 5,03 €". */}
            {paid !== null && paidMethod !== null && <span className="order-1 text-lg font-semibold text-ink-muted compact:text-sm snug:text-sm">{PAID_WORDS[paidMethod]}</span>}
          </p>
          {paid !== null && <p className="text-right text-sm text-ink-muted compact:hidden snug:text-left snug:leading-4">{savedText}</p>}
          <button
            ref={openLinesRef}
            type="button"
            aria-label={`Ver el ticket: ${lineCount}, ${formatEur(total)}`}
            disabled={empty}
            onClick={() => setLinesOpen(true)}
            className="absolute -inset-px rounded-key active:bg-ink/5 roomy:hidden"
          />
        </div>
        <Button variant="primary" size="xl" fullWidth icon={<ReceiptEuro className="size-7" aria-hidden />} disabled={empty} loading={checkingOut} onClick={onCheckout} className="compact:min-h-16 snug:min-h-16 snug:px-3">
          Cobrar
        </Button>
        {/* Compact, there is no list to say it in. Last, so that the total and "Cobrar" keep their row. */}
        {whatNext && <div className="col-span-full leading-5 empty:hidden roomy:hidden">{whatNext}</div>}
      </footer>
      <p role="status" className="sr-only">
        {paid !== null ? `Venta cobrada${paidMethod === null ? "" : ` ${PAID_WORDS[paidMethod]}`}: ${formatEur(paid)}. ${savedText}` : ""}
      </p>
      <p role="status" className="sr-only">
        {empty ? "" : said}
      </p>

      {/* Compact only: the lines the footer's total key opens. */}
      <Modal
        open={linesOpen && !empty}
        onClose={() => setLinesOpen(false)}
        title={`Ticket (${lines.length})`}
        footer={
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" variant="ghost" disabled={checkingOut} onClick={vaciar}>
              Vaciar
            </Button>
            <Button size="lg" icon={<X className="size-6" aria-hidden />} onClick={() => setLinesOpen(false)}>
              Cerrar
            </Button>
          </div>
        }
      >
        <ol className="-mx-5 -mt-4 divide-y divide-line border-b border-line">
          {lines.map((l) => {
            // Closing with the last line: the next line added must not reopen this sheet.
            const leaving = (away: () => void) => () => {
              if (lines.length === 1) setLinesOpen(false);
              away();
            };
            return isUnitLine(l) ? (
              <UnitRow key={l.line_id} line={l} disabled={checkingOut} onLess={l.units === 1 ? leaving(() => onLess(l.line_id)) : () => onLess(l.line_id)} onMore={() => onMore(l)} />
            ) : (
              <TicketRow key={l.line_id} line={l} disabled={checkingOut} onRemove={leaving(() => onRemove(l.line_id))} />
            );
          })}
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
