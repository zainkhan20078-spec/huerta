"use client";

import { int, keepTogether, NOTHING, signed, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { categoryLabel } from "@/lib/day-close/ledger";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import type { PurchaseGroup } from "@/lib/purchase/view";
import { stockHead, stockText } from "@/lib/purchase/words";
import { onDay } from "@/lib/purchase/reasons";
import { eurOf, oldPrice, ownNote } from "@/lib/purchase/order-words";
import { Change } from "./Change";

/** "47 cajas. Nochevieja el jueves: +30 %": what a category adds up to, and the reason all of it shares. */
export function categoryNote(group: PurchaseGroup, view: PurchaseView): string {
  const fiesta = view.categoryFiestas.find((f) => f.category === group.category);
  return `${formatCount(group.crates, CRATE_WORDS)}${group.category === "Envasados" && !group.rows.some((r) => r.kept) ? ", por el mínimo de cada tienda" : ""}${fiesta ? `. ${fiesta.name} ${onDay(fiesta.date, view.today)}: ${fiesta.effect}` : ""}`;
}

/** Nobody has a figure for it and he wrote none: "–", never "buy 0". */
export const noFigure = (row: PurchaseRow) => (row.own ? row.own.calculated === null && row.own.mine === null : row.unsure === true);

/** In the column "Coste, €" the unit stands in the head. */
const euros = (cents: number) => eurOf(cents).replace(/\s€$/, "");

const HEAD = "sticky top-[var(--demo-strip,0px)] z-10 h-15 bg-pizarra px-1.5 py-2 align-top text-sm font-semibold text-tiza";
const CELL = "h-16 border-t border-line px-1.5";

/**
 * The order from sm up: one 64 px row per product, which is what is tapped, by category with
 * its crates. The head keeps the totals of the rows shown; `changeTotal`: that of the changes too.
 */
export function PurchaseTable({ view, groups, changeTotal, selected, onSelect }: { view: PurchaseView; groups: readonly PurchaseGroup[]; changeTotal: boolean; selected: string | null; onSelect: (row: PurchaseRow) => void }) {
  const rows = groups.flatMap((g) => g.rows);
  const crates = rows.filter((r) => r.unit === "g").reduce((acc, r) => acc + r.crates, 0);
  const packaged = rows.filter((r) => r.unit === "unit").reduce((acc, r) => acc + r.crates, 0);
  const change = rows.reduce((acc, r) => acc + (r.deltaCrates ?? 0), 0);
  const usual = rows.reduce((acc, r) => acc + (r.usualCrates ?? 0), 0);
  const money = view.order?.money ?? false;
  const cents = rows.reduce((acc, r) => acc + (r.crates > 0 ? (r.own?.cents ?? 0) : 0), 0);
  // His order or its money on: the usual figure gets a column of its own.
  const two = view.order !== undefined;
  // Beside the sum panel there is no room for the stock and the euros both: the panel has the stock.
  // Taken to no width and not out of the table, or the category rows would keep its place.
  const stockHidden = money ? "lg:max-[80rem]:invisible lg:max-[80rem]:w-0 lg:max-[80rem]:overflow-hidden lg:max-[80rem]:px-0! lg:max-[80rem]:whitespace-nowrap" : "";
  return (
    <table className="num w-full table-fixed border-separate border-spacing-0 rounded-card border border-line bg-surface">
      <caption className="sr-only">Cajas que comprar de cada producto</caption>
      <colgroup>
        <col className="w-15 min-[72rem]:w-16" />
        <col className="w-[31%]" />
        <col />
        {two && <col className="w-14" />}
        <col className="w-20 min-[72rem]:w-22" />
        {money && <col className="w-22" />}
        <col className={cn("w-34 min-[72rem]:w-34", view.stockUnknownIn.length > 0 ? "lg:w-31" : "lg:w-24", stockHidden)} />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={cn(HEAD, "rounded-tl-[7px] text-right")}>
            Cajas{" "}
            <span className="block text-base font-bold whitespace-nowrap text-white">
              {int(crates)}
              {packaged > 0 && <span className="text-sm font-normal"> +{int(packaged)}<span className="sr-only"> de envasados</span></span>}
            </span>
          </th>
          <th scope="col" className={cn(HEAD, "text-left")}>
            Producto
          </th>
          <th scope="col" className={cn(HEAD, "text-left")}>
            Motivo
          </th>
          {two && (
            <th scope="col" className={cn(HEAD, "text-right")}>
              Sueles <span className="block text-base font-bold text-white">{int(usual)}</span>
            </th>
          )}
          <th scope="col" className={cn(HEAD, "text-right")}>
            Cambio {changeTotal && <span className="block text-base font-bold text-white">{change === 0 ? NOTHING : signed(change, int)}</span>}
          </th>
          {money && (
            <th scope="col" className={cn(HEAD, "text-right", money && "lg:max-[80rem]:rounded-tr-[7px] lg:max-[80rem]:pr-4")}>
              Coste, € <span className="block text-base font-bold text-white">{cents === 0 ? NOTHING : euros(cents)}</span>
            </th>
          )}
          <th scope="col" className={cn(HEAD, "rounded-tr-[7px] pr-4 text-right", stockHidden)}>
            {stockHead(view)}
          </th>
        </tr>
      </thead>
      {groups.map((group) => (
        <tbody key={group.category}>
          <tr>
            <th scope="rowgroup" colSpan={5 + (two ? 1 : 0) + (money ? 1 : 0)} className="sticky top-[calc(var(--demo-strip,0px)+60px)] z-[5] h-10 border-t border-edge bg-canvas px-4 text-left font-bold">
              {categoryLabel(group.category)} <span className="ml-2 text-sm font-normal text-ink-muted">{categoryNote(group, view)}</span>
            </th>
          </tr>
          {group.rows.map((row) => {
            const active = row.id === selected;
            const note = ownNote(row);
            return (
              <tr key={row.id} onClick={() => onSelect(row)} className={cn("cursor-pointer", active && "bg-canvas")}>
                <td className={cn(CELL, "cartel text-right text-2xl", row.crates === 0 && "text-ink-muted")}>{noFigure(row) ? NOTHING : int(row.crates)}</td>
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
                  {note !== null && <span className={cn("block font-semibold", note.amber ? "w-fit rounded-tag bg-warn-soft px-1.5 text-warn-ink" : "text-ink")}>{note.text}</span>}
                  {note === null && (row.reason !== NOTHING || row.doubt === null) && <span className="block">{row.reason}</span>}
                  {row.doubt !== null && <span className={cn("block", row.doubtAmber && note?.amber !== true && "w-fit rounded-tag bg-warn-soft px-1.5 font-semibold text-warn-ink")}>{keepTogether(row.doubt)}</span>}
                </td>
                {two && <td className={cn(CELL, "text-right", row.usualCrates === null && "text-ink-muted")}>{row.usualCrates === null ? NOTHING : int(row.usualCrates)}</td>}
                <td className={cn(CELL, "text-right")}>
                  <Change row={row} />
                </td>
                {money && (
                  <td className={cn(CELL, "text-right lg:max-[80rem]:pr-4")}>
                    {row.crates === 0 ? <span className="text-ink-muted">{NOTHING}</span> : row.own?.cents == null ? <span className="text-ink-muted">{UNKNOWN}</span> : euros(row.own.cents)}
                    {row.crates > 0 && row.own?.oldCostDay && <span className="block text-sm text-ink-muted">{oldPrice(row.own.oldCostDay)}</span>}
                  </td>
                )}
                <td className={cn(CELL, "pr-4 text-right", row.stockShown === "unknown" && "text-ink-muted", stockHidden)}>{stockText(row)}</td>
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
