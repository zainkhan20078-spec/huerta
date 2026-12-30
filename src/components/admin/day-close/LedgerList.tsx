"use client";

import { ChevronDown } from "lucide-react";
import { NOTHING, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { categoryLabel, productNotes, productSum, type LedgerRow } from "@/lib/day-close/ledger";
import type { DayCloseView } from "@/lib/day-close/types";
import type { Scope } from "@/lib/day-close/view";
import type { LedgerProps } from "./LedgerTable";

/** Phones: what was sold and what is left; a tap opens the product's own sum. */

const COLUMNS = "grid grid-cols-[1fr_5rem_5.25rem] gap-2 pr-9 pl-3 text-right";
/** From this many rows on, what is off screen is not drawn until it is needed. */
const MANY_ROWS = 300;

function OwnSum({ view, row, scope }: { view: DayCloseView; row: LedgerRow; scope: Scope }) {
  const sum = productSum(view, row.product, scope);
  const line = "relative flex justify-between gap-3 pl-5 leading-7";
  return (
    <div className="num px-3 pt-1 pr-9 pb-4">
      <dl>
        {sum.terms.map((term) => (
          <div key={term.label} className={line}>
            <dt>
              <span aria-hidden className="absolute left-0 text-ink-muted">
                {term.sign}
              </span>
              {term.label}
            </dt>
            <dd>{term.value}</dd>
          </div>
        ))}
        <div className={cn(line, "mt-1 border-t border-ink pt-1 font-bold")}>
          <dt>
            <span aria-hidden className="absolute left-0">
              =
            </span>
            Queda
          </dt>
          <dd>{sum.closing}</dd>
        </div>
      </dl>
      <dl className="mt-3">
        <div className={line}>
          <dt>Ventas, €</dt>
          <dd>{sum.revenue}</dd>
        </div>
        <div className={line}>
          <dt>Margen, €</dt>
          <dd>{sum.margin}</dd>
        </div>
      </dl>
      {productNotes(view, row.product).map((note) => (
        <p key={note} className="mt-2 text-sm text-ink-muted">
          {note}
        </p>
      ))}
    </div>
  );
}

function Item({ view, row, scope, opened, lazy, onToggle }: { view: DayCloseView; row: LedgerRow; scope: Scope; opened: boolean; lazy: boolean; onToggle: () => void }) {
  const { product, cells } = row;
  return (
    <li className={cn("border-t border-line", lazy && "[contain-intrinsic-size:auto_65px] [content-visibility:auto]")}>
      <button type="button" aria-expanded={opened} onClick={onToggle} className={cn(COLUMNS, "relative min-h-16 w-full items-center py-2 select-none focus-visible:-outline-offset-4 active:bg-canvas")}>
        <span className="min-w-0 text-left">
          <span className="block leading-5 font-semibold wrap-break-word hyphens-auto">{product.name}</span>
          {row.problems.map((problem) => (
            <span key={problem} className="block text-sm font-semibold text-alert-ink">
              {problem}
            </span>
          ))}
          {cells.revenue !== NOTHING && cells.revenue !== UNKNOWN && <span className="block text-sm text-ink-muted">{cells.revenue} €</span>}
        </span>
        <span className={cn((cells.sold === NOTHING || cells.sold === UNKNOWN) && "text-ink-muted")}>
          <span className="sr-only">Vendido </span>
          {cells.sold}
        </span>
        <span>
          <span className="sr-only">Queda </span>
          <span className={cn("block leading-5 font-bold", cells.closing?.startsWith("−") && "text-alert-ink", cells.closing === UNKNOWN && "font-normal text-ink-muted")}>{cells.closing}</span>
          {cells.crates !== "" && cells.crates !== NOTHING && cells.crates !== UNKNOWN && <span className="block text-sm text-ink-muted">{cells.crates} cajas</span>}
        </span>
        <ChevronDown className={cn("absolute right-2 size-5 text-ink-muted", opened && "rotate-180")} aria-hidden />
      </button>
      {opened && <OwnSum view={view} row={row} scope={scope} />}
    </li>
  );
}

export function LedgerList({ view, ledger, shown, open, onToggle, scope }: LedgerProps & { scope: Scope }) {
  return (
    <div className="num rounded-card border border-line bg-surface">
      <div className="sticky top-[var(--demo-strip,0px)] z-10 rounded-t-[7px] bg-pizarra py-2 text-white">
        <div className={cn(COLUMNS, "text-sm font-semibold text-tiza")}>
          <span className="text-left">Producto</span>
          <span>Vendido</span>
          <span>Queda</span>
        </div>
        <div className={cn(COLUMNS, "font-bold")}>
          <span className="text-left text-sm leading-6 font-semibold text-tiza">En {ledger.per}</span>
          <span>{ledger.totals.sold}</span>
          <span>{ledger.totals.closing}</span>
        </div>
      </div>
      {ledger.sections.map((section) => (
        <section key={section.category ?? "all"} aria-label={section.category === null ? "Productos" : categoryLabel(section.category)}>
          {section.category !== null && (
            <h3 className={cn(COLUMNS, "sticky top-[calc(var(--demo-strip,0px)+60px)] z-[5] min-h-10 items-center border-t border-line bg-canvas font-semibold")}>
              <span className="text-left">
                {categoryLabel(section.category)} <span className="text-sm text-ink-muted">{section.rows.length}</span>
              </span>
              <span>{section.totals.sold}</span>
              <span>{section.totals.closing}</span>
            </h3>
          )}
          <ul>
            {section.rows.map((row) => (
              <Item key={row.product.id} view={view} row={row} scope={scope} opened={open.has(row.product.id)} lazy={shown >= MANY_ROWS} onToggle={() => onToggle(row.product.id)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
