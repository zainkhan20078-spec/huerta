"use client";

import { int, keepTogether, NOTHING, signed } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { categoryLabel } from "@/lib/day-close/ledger";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import type { PurchaseGroup } from "@/lib/purchase/view";
import { stockHead, stockText } from "@/lib/purchase/words";
import { onDay } from "@/lib/purchase/reasons";
import { Change } from "./Change";

/** "47 cajas. Nochevieja el jueves: +30 %": what a category adds up to, and the reason all of it shares. */
export function categoryNote(group: PurchaseGroup, view: PurchaseView): string {
  const fiesta = view.categoryFiestas.find((f) => f.category === group.category);
  return `${formatCount(group.crates, CRATE_WORDS)}${fiesta ? `. ${fiesta.name} ${onDay(fiesta.date, view.today)}: ${fiesta.effect}` : ""}`;
}

const HEAD = "sticky top-[var(--demo-strip,0px)] z-10 h-15 bg-pizarra px-1.5 py-2 align-top text-sm font-semibold text-tiza";
const CELL = "h-16 border-t border-line px-1.5";

/**
 * The order from sm up: one 64 px row per product, which is what is tapped, by category with
 * its crates. The head keeps the totals of the rows shown; `changeTotal`: that of the changes too.
 */
export function PurchaseTable({ view, groups, changeTotal, selected, onSelect }: { view: PurchaseView; groups: readonly PurchaseGroup[]; changeTotal: boolean; selected: string | null; onSelect: (row: PurchaseRow) => void }) {
  const rows = groups.flatMap((g) => g.rows);
  const crates = rows.reduce((acc, r) => acc + r.crates, 0);
  const change = rows.reduce((acc, r) => acc + (r.deltaCrates ?? 0), 0);
  return (
    <table className="num w-full table-fixed border-separate border-spacing-0 rounded-card border border-line bg-surface">
      <caption className="sr-only">Cajas que comprar de cada producto</caption>
      <colgroup>
        <col className="w-15 min-[72rem]:w-16" />
        <col className="w-[31%]" />
        <col />
        <col className="w-20 min-[72rem]:w-22" />
        <col className={cn("w-34 min-[72rem]:w-34", view.stockUnknownIn.length > 0 ? "lg:w-31" : "lg:w-24")} />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={cn(HEAD, "rounded-tl-[7px] text-right")}>
            Cajas <span className="block text-base font-bold text-white">{int(crates)}</span>
          </th>
          <th scope="col" className={cn(HEAD, "text-left")}>
            Producto
          </th>
          <th scope="col" className={cn(HEAD, "text-left")}>
            Motivo
          </th>
          <th scope="col" className={cn(HEAD, "text-right")}>
            Cambio {changeTotal && <span className="block text-base font-bold text-white">{change === 0 ? NOTHING : signed(change, int)}</span>}
          </th>
          <th scope="col" className={cn(HEAD, "rounded-tr-[7px] pr-4 text-right")}>
            {stockHead(view)}
          </th>
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody key={group.category}>
          <tr>
            <th scope="rowgroup" colSpan={5} className="sticky top-[calc(var(--demo-strip,0px)+60px)] z-[5] h-10 border-t border-edge bg-canvas px-4 text-left font-bold">
              {categoryLabel(group.category)} <span className="ml-2 text-sm font-normal text-ink-muted">{categoryNote(group, view)}</span>
            </th>
          </tr>
          {group.rows.map((row) => {
            const active = row.id === selected;
            return (
              <tr key={row.id} onClick={() => onSelect(row)} className={cn("cursor-pointer", active && "bg-canvas")}>
                <td className={cn(CELL, "cartel text-right text-2xl", row.crates === 0 && "text-ink-muted")}>{int(row.crates)}</td>
                <th scope="row" className={cn(CELL, "py-0 text-left font-semibold")}>
                  {/* The row takes the tap; the key is for the keyboard and for screen readers. */}
                  <button
                    type="button"
                    aria-current={active || undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(row);
                    }}
                    className="-ml-1.5 flex min-h-15.75 w-full items-center rounded-tag pl-1.5 text-left leading-5 font-semibold wrap-break-word focus-visible:-outline-offset-4"
                  >
                    {row.name}
                  </button>
                </th>
                <td className={cn(CELL, "text-sm text-ink-muted")}>
                  {(row.reason !== NOTHING || row.doubt === null) && <span className="block">{row.reason}</span>}
                  {row.doubt !== null && <span className="block">{keepTogether(row.doubt)}</span>}
                </td>
                <td className={cn(CELL, "text-right")}>
                  <Change row={row} />
                </td>
                <td className={cn(CELL, "pr-4 text-right", row.stockShown === "unknown" && "text-ink-muted")}>{stockText(row)}</td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
