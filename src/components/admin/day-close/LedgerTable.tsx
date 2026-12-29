"use client";

import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { NOTHING, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { categoryLabel, productNotes, SORT_OF_COLUMN, type Ledger, type LedgerColumn, type LedgerRow } from "@/lib/day-close/ledger";
import { productShopTable } from "@/lib/day-close/shop-table";
import type { DayCloseView } from "@/lib/day-close/types";
import type { SortDirection, SortKey } from "@/lib/day-close/view";
import { formatCount } from "@/lib/money";
import { ShopSumTable } from "./ShopSumTable";

/**
 * The ledger from lg up: 40 px rows to read (64 px where a finger opens them), the head with
 * the totals and each category's subtotals kept in sight. A row opens into the product's own
 * sum, shop by shop.
 */

export interface LedgerSort {
  key: SortKey;
  direction: SortDirection;
}

export interface LedgerProps {
  view: DayCloseView;
  ledger: Ledger;
  /** Products shown and products there are, for the first cell of the totals. */
  shown: number;
  all: number;
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
}

const LABELS: Record<Exclude<LedgerColumn, `shop:${number}`>, string> = {
  opening: "Había",
  received: "Entró",
  transfers: "Traspasos",
  sold: "Vendido",
  waste: "Merma",
  closing: "Queda",
  crates: "Cajas",
  revenue: "Ventas €",
};

const isShop = (column: LedgerColumn): column is `shop:${number}` => column.startsWith("shop:");
const shopOf = (column: `shop:${number}`) => Number(column.slice(5));

/**
 * Column widths: the ledger of three shops, of one, and of three with a column more. From lg as
 * narrow as the figures allow, so names stay whole; wider from 1100 and from 1320 px.
 */
const WIDTHS = {
  shops: {
    kg: "w-22.5 min-[68.75rem]:w-24 min-[82.5rem]:w-29.5",
    small: "w-18.5 min-[68.75rem]:w-20 min-[82.5rem]:w-26",
    crates: "w-13 min-[68.75rem]:w-15.5 min-[82.5rem]:w-20",
    euros: "w-24 min-[68.75rem]:w-28 min-[82.5rem]:w-34",
  },
  one: { kg: "w-28 min-[82.5rem]:w-33", small: "w-20 min-[82.5rem]:w-26", crates: "w-15.5 min-[82.5rem]:w-20", euros: "w-28 min-[82.5rem]:w-34" },
  wide: {
    kg: "w-22.5 min-[82.5rem]:w-27",
    small: "w-18.5 min-[68.75rem]:w-19 min-[82.5rem]:w-24",
    crates: "w-13 min-[82.5rem]:w-18",
    euros: "w-24 min-[82.5rem]:w-30",
  },
} as const;

function widthOf(column: LedgerColumn, widths: (typeof WIDTHS)[keyof typeof WIDTHS]): string {
  if (isShop(column) || column === "waste") return widths.small;
  if (column === "crates") return widths.crates;
  return column === "revenue" ? widths.euros : widths.kg;
}

/** Three tones: totals in bold ink, figures in ink, breakdowns muted. */
function tone(column: LedgerColumn, text: string | undefined): string {
  if (text === NOTHING || text === UNKNOWN) return "font-normal text-ink-muted";
  if (column === "closing" && text?.startsWith("−")) return "font-bold text-alert-ink";
  if (column === "sold" || column === "closing") return "font-bold";
  return isShop(column) || column === "crates" ? "text-ink-muted" : "";
}

const CELL = "border-t border-line pl-3 text-right whitespace-nowrap last:pr-4";

function Cells({ columns, cells, className }: { columns: readonly LedgerColumn[]; cells: LedgerRow["cells"]; className?: string }) {
  return columns.map((column) => (
    <td key={column} className={cn(CELL, tone(column, cells[column]), className)}>
      {cells[column]}
    </td>
  ));
}

/** A head that sorts. The key is as wide as its column and as tall as the label and the total under it: 64 px and more. */
function SortHead({ label, active, direction, onSort, first }: { label: ReactNode; active: boolean; direction: SortDirection; onSort: () => void; first?: boolean }) {
  const Arrow = direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      onClick={onSort}
      className={cn("relative inline-flex h-7 items-end gap-1 align-bottom leading-4 focus-visible:outline-white after:absolute after:top-0 after:-bottom-10", first ? "after:-inset-x-2" : "w-full justify-end after:right-0 after:-left-3")}
    >
      {active && <Arrow className="size-4 shrink-0" aria-hidden />}
      {label}
    </button>
  );
}

function OpenedRow({ view, row, columns }: { view: DayCloseView; row: LedgerRow; columns: number }) {
  const notes = productNotes(view, row.product);
  return (
    <tr>
      <td colSpan={columns} className="border-t border-line bg-canvas px-4 pt-3 pb-5">
        <div className="flex items-start gap-8">
          <ShopSumTable
            className="w-full max-w-3xl"
            caption={`${row.product.name}, tienda por tienda`}
            shops={view.shops.map((s) => s.name)}
            groups={productShopTable(view, row.product)}
          />
          {notes.length > 0 && (
            <ul className="num flex max-w-80 flex-col gap-2 text-sm text-ink-muted">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      </td>
    </tr>
  );
}

export function LedgerTable({ view, ledger, shown, all, open, onToggle, caption, oneShop, sort, onSort }: LedgerProps & { caption: string; oneShop: boolean; sort: LedgerSort | null; onSort: (key: SortKey) => void }) {
  const { columns } = ledger;
  const shops = columns.filter(isShop);
  const before = columns.indexOf(shops[0] ?? "sold");
  const widths = oneShop ? WIDTHS.one : columns.includes("transfers") ? WIDTHS.wide : WIDTHS.shops;
  const products = shown === all ? formatCount(all, { one: "producto", other: "productos" }) : `${shown} de ${formatCount(all, { one: "producto", other: "productos" })}`;
  const sticky = oneShop ? "top-[calc(var(--demo-strip,0px)+72px)]" : "top-[calc(var(--demo-strip,0px)+100px)]";

  return (
    <table className="num w-full table-fixed border-separate border-spacing-0 rounded-card border border-line bg-surface">
      <caption className="sr-only">{caption}</caption>
      <colgroup>
        <col />
        {columns.map((column) => (
          <col key={column} className={widthOf(column, widths)} />
        ))}
      </colgroup>
      <thead className="sticky top-[var(--demo-strip,0px)] z-10 text-sm text-tiza [&_td]:bg-pizarra [&_th]:bg-pizarra [&_tr:first-child>*:first-child]:rounded-tl-[7px] [&_tr:first-child>*:last-child]:rounded-tr-[7px]">
        {!oneShop && (
          <tr className="h-7">
            <td colSpan={before + 1} />
            <th scope="colgroup" colSpan={shops.length + 1} className="pt-1 pl-3 font-semibold">
              <span className="block border-b border-tiza/50 pb-0.5">Vendido</span>
            </th>
            <td colSpan={columns.length - before - shops.length - 1} />
          </tr>
        )}
        <tr className="h-7">
          <th scope="col" className="pl-4 text-left align-bottom leading-4 font-semibold">
            <SortHead first label="Producto" active={false} direction="asc" onSort={() => onSort("name")} />
          </th>
          {columns.map((column) => {
            const key = SORT_OF_COLUMN[column];
            const label = isShop(column) ? view.shops[shopOf(column)].name : column === "sold" && !oneShop ? ledger.soldHead : LABELS[column];
            const active = key !== undefined && sort?.key === key;
            return (
              // A shop with a long name takes two lines.
              <th
                key={column}
                scope="col"
                aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
                className="pl-3 text-right align-bottom leading-4 font-semibold wrap-break-word last:pr-4"
              >
                {key === undefined ? label : <SortHead label={label} active={active} direction={sort?.direction ?? "desc"} onSort={() => onSort(key)} />}
              </th>
            );
          })}
        </tr>
        <tr className="h-11">
          <th scope="row" className="pb-2 pl-4 text-left font-semibold">
            {products}, en {ledger.per}
          </th>
          {columns.map((column) => (
            <td key={column} className={cn("pb-2 pl-3 text-right text-base whitespace-nowrap last:pr-4", isShop(column) || ledger.totals[column] === NOTHING ? "" : "font-bold text-white")}>
              {ledger.totals[column]}
            </td>
          ))}
        </tr>
      </thead>
      {ledger.sections.map((section) => (
        <tbody key={section.category ?? "all"}>
          {section.category !== null && (
            <tr className="h-10 font-semibold [&>*]:sticky [&>*]:border-edge [&>*]:bg-canvas">
              <th scope="rowgroup" className={cn("z-[5] border-t pl-4 text-left font-semibold", sticky)}>
                {categoryLabel(section.category)} <span className="text-sm text-ink-muted">{section.rows.length}</span>
              </th>
              <Cells columns={columns} cells={section.totals} className={cn("z-[5]", sticky)} />
            </tr>
          )}
          {section.rows.map((row) => {
            const { product } = row;
            const opened = open.has(product.id);
            return (
              <Fragment key={product.id}>
                <tr onClick={() => onToggle(product.id)} className={cn("group/row h-10 cursor-pointer pointer-coarse:h-16", opened && "bg-canvas")}>
                  <th scope="row" className="border-t border-line p-0 text-left font-semibold">
                    <button
                      type="button"
                      aria-expanded={opened}
                      // The row takes the tap: the key is here for the keyboard and for screen readers.
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggle(product.id);
                      }}
                      className="flex min-h-9.75 w-full items-center gap-2 pr-1 pl-4 text-left font-semibold focus-visible:-outline-offset-4 pointer-coarse:min-h-15.75"
                    >
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 leading-5 wrap-break-word">
                        {product.name}
                        {row.problems.map((problem) => (
                          <span key={problem} className="text-sm text-alert-ink">
                            {problem}
                          </span>
                        ))}
                      </span>
                      <ChevronDown
                        aria-hidden
                        className={cn(
                          "ml-auto size-4 shrink-0 text-ink-muted",
                          opened ? "rotate-180" : "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100",
                        )}
                      />
                    </button>
                  </th>
                  <Cells columns={columns} cells={row.cells} />
                </tr>
                {opened && <OpenedRow view={view} row={row} columns={columns.length + 1} />}
              </Fragment>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
