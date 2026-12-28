import { UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import type { ShopTableGroup, ShopTableRow } from "@/lib/day-close/shop-table";

const HEAD = "h-9 pl-2 text-right text-sm font-semibold text-ink-muted";

/** Phones leave out the last column: there the last shop's figures end 16 px from the edge, 12 on the narrowest. */
const isLast = (i: number, all: readonly unknown[]) => i === all.length - 1 && "max-sm:pr-4 max-[23.75rem]:pr-3";

function Row({ row }: { row: ShopTableRow }) {
  const cell = cn("h-9 border-t pl-2 text-right", row.result ? "border-ink font-bold" : "border-line");
  return (
    <tr>
      <th scope="row" className={cn("relative h-9 border-t pl-9 text-left max-[23.75rem]:pl-7", row.result ? "border-ink font-bold" : "border-line font-normal")}>
        {row.sign && (
          <span aria-hidden className={cn("absolute left-4 max-[23.75rem]:left-3", !row.result && "text-ink-muted")}>
            {row.sign}
          </span>
        )}
        {row.label}
      </th>
      {row.cells.map((text, i) => (
        <td key={i} className={cn(cell, isLast(i, row.cells), text === UNKNOWN && "text-ink-muted")}>
          {text}
        </td>
      ))}
      <td className={cn(cell, "pr-4 max-sm:hidden", !row.result && "font-semibold", row.total === UNKNOWN && "text-ink-muted")}>{row.total}</td>
    </tr>
  );
}

/**
 * A day's sums with one column per shop: Había, Entró, Traspasos, Vendido, Merma, Queda, then
 * the euros. Phones leave out the column that adds the shops up: the slate above has it.
 */
export function ShopSumTable({ caption, shops, groups, className }: { caption: string; shops: readonly string[]; groups: readonly ShopTableGroup[]; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-card border border-line bg-surface print:text-sm", className)}>
      <table className="num w-full table-fixed border-collapse">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col className="w-28.5 max-[23.75rem]:w-26.5 sm:w-[26%]" />
          {/* Phones: the last shop's column takes what is left, its margin included. */}
          {shops.map((name, i) => (
            <col key={name} className={i < shops.length - 1 ? "w-19 max-[23.75rem]:w-17.5 sm:w-auto" : undefined} />
          ))}
          <col className="max-sm:hidden sm:w-[22%]" />
        </colgroup>
        {groups.map((group, g) => (
          <tbody key={group.head}>
            <tr>
              <th scope={g === 0 ? "col" : "rowgroup"} colSpan={g === 0 ? 1 : shops.length + 1} className={cn("pl-4 text-left text-sm font-semibold text-ink-muted max-[23.75rem]:pl-3", g === 0 ? "h-9" : "h-11 pt-4")}>
                {group.head}
              </th>
              {g === 0 &&
                shops.map((name, i) => (
                  <th key={name} scope="col" className={cn(HEAD, isLast(i, shops))}>
                    {name}
                  </th>
                ))}
              {/* Said again only when it adds up other shops. */}
              {g === 0 || (group.totalHead !== "" && group.totalHead !== groups[0].totalHead) ? (
                <th scope="col" className={cn("pr-4 pl-2 text-right text-sm font-semibold max-sm:hidden", g > 0 && "pt-4")}>
                  {group.totalHead}
                </th>
              ) : (
                <td className="max-sm:hidden" />
              )}
            </tr>
            {group.rows.map((row) => (
              <Row key={row.label} row={row} />
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
