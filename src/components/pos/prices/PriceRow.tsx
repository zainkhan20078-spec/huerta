"use client";

import { Check } from "lucide-react";
import { cameBack, viewOf, type PriceDraft } from "@/lib/closing/prices";
import { cameBackLine, changedUnderYou, newHereLine, offerNote, rowName, stillAt } from "@/lib/closing/price-words";
import type { ChangedPrice } from "@/lib/closing/types";
import { cn } from "@/lib/cn";
import { formatInt, formatPriceNumber } from "@/lib/money";

/** Code, price and the units of an offer: what is keyed in, readable from a metre away. */
const KEYED = "num cartel text-readout whitespace-nowrap";

/** Columns from 46rem of rows: tick, code, product, before, now. Narrower: the figures go under the name. */
export function priceColumns(withCode: boolean): string {
  return withCode
    ? "grid-cols-[2rem_minmax(0,1fr)] @min-[46rem]:grid-cols-[2rem_7rem_minmax(0,1fr)_5.5rem_14rem]"
    : "grid-cols-[2rem_minmax(0,1fr)] @min-[46rem]:grid-cols-[2rem_minmax(0,1fr)_5.5rem_14rem]";
}

/** The new price on its card: dark = key this in, grey = done. */
function Card({ children, done }: { children: React.ReactNode; done: boolean }) {
  return <span className={cn("inline-flex items-baseline gap-2 rounded-tag px-3 py-1", done ? "bg-line text-ink-muted" : "bg-pizarra text-white")}>{children}</span>;
}

export interface PriceRowProps {
  row: ChangedPrice;
  withCode: boolean;
  /** Ticked, or already confirmed: nothing left to key in. */
  done: boolean;
  /** Came while the list was open. */
  added?: boolean;
  /** The price this screen showed before, if it changed under somebody's eyes. */
  changed?: PriceDraft["seen"][string] | null;
  shopConfirmed: boolean;
  /** Left out: only shown (confirmed). */
  onToggle?: () => void;
}

export function PriceRow({ row, withCode, done, added = false, changed = null, shopConfirmed, onToggle }: PriceRowProps) {
  const view = viewOf(row);
  const { offer } = view;
  // Back at the confirmed price says more than what it said a moment ago: the scale may have either.
  const alerts = done ? null : cameBack(row) ? cameBackLine(row) : changed ? changedUnderYou(row, changed.main) : null;
  const newHere = newHereLine(row, shopConfirmed);
  const offerText = offer === null ? null : offerNote(offer);
  const notes = [added ? "Nuevo" : null, alerts, newHere, offerText].filter((n) => n !== null);
  const before = view.key ? (view.before === null ? "–" : formatPriceNumber(view.before)) : null;

  const content = (
    <span className={cn("grid w-full items-center gap-x-3 gap-y-1 px-3 py-2 text-left @min-[46rem]:px-4", priceColumns(withCode))}>
      <span aria-hidden className={cn("grid size-8 place-items-center self-start rounded-tag border-2 text-white @min-[46rem]:self-center", done ? "border-primary bg-primary" : "border-field bg-surface")}>
        {done && <Check className="size-6" strokeWidth={3} />}
      </span>
      {/* On a narrow screen code and name share a line; in columns each has its own. */}
      <span className="flex min-w-0 items-center gap-3 @min-[46rem]:contents">
        {withCode && <span className={cn(KEYED, "@min-[46rem]:text-right", done && "text-ink-muted")}>{row.code}</span>}
        <span className="min-w-0 flex-1">
          <span className={cn("cartel block text-3xl leading-8 wrap-break-word hyphens-auto", done && "text-ink-muted")}>{row.name}</span>
          {added && <span className="block font-bold">Nuevo</span>}
        </span>
      </span>
      <span className="col-start-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 @min-[46rem]:contents">
        <span className={cn("num text-2xl text-ink-muted @min-[46rem]:text-right", before === null && "@max-[46rem]:hidden")}>
          {before !== null && (
            <>
              <span className="text-base @min-[46rem]:sr-only">antes </span>
              {before}
            </>
          )}
        </span>
        <span className="flex justify-end">
          {view.key ? (
            <Card done={done}>
              <span className={KEYED}>{formatPriceNumber(view.price)}</span>
              <span className="text-base font-semibold">€/{view.unit}</span>
            </Card>
          ) : (
            <span className="num text-2xl text-ink-muted">{stillAt(view.price)}</span>
          )}
        </span>
      </span>
      {offer?.kind === "set" && offer.key && (
        <span className="col-start-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 @min-[46rem]:col-end-[-1]">
          <span className="flex items-center gap-2 text-lg font-semibold">
            Desde <span className={cn(KEYED, done && "text-ink-muted")}>{formatInt(offer.offer.units)}</span> unidades, cada una
          </span>
          <Card done={done}>
            <span className={KEYED}>{formatPriceNumber(offer.offer.perCents / 100)}</span>
            <span className="text-base font-semibold">€/ud</span>
          </Card>
        </span>
      )}
      {(alerts || newHere || offerText) && (
        <span className="col-start-2 flex flex-col gap-0.5 @min-[46rem]:col-end-[-1]">
          {alerts && <span className="num text-lg font-semibold text-warn-ink">{alerts}</span>}
          {offerText && <span className={cn("num", offer?.kind === "ended" || offer?.kind === "impossible" ? "text-2xl leading-8 font-bold" : "text-ink-muted")}>{offerText}</span>}
          {newHere && <span className="text-ink-muted">{newHere}</span>}
        </span>
      )}
    </span>
  );

  const box = cn("flex min-h-20 w-full", done && "bg-canvas");
  return (
    <li>
      {onToggle ? (
        <button type="button" role="checkbox" aria-checked={done} aria-label={rowName(row, notes)} onClick={onToggle} className={cn(box, "select-none focus-visible:-outline-offset-4 active:bg-canvas")}>
          {content}
        </button>
      ) : (
        <div className={box}>{content}</div>
      )}
    </li>
  );
}
