import { UNKNOWN } from "@/lib/admin/figures";
import type { Measure } from "@/lib/admin/dashboard";
import { cn } from "@/lib/cn";

const HEAD = "px-2 pt-2 pb-1.5 align-bottom text-sm font-semibold first:pl-4 last:pr-4";
const CELL = "border-t border-line px-2 first:pl-4 last:pr-4";
/** The phone's: four figures in the width of the screen. */
const NARROW = "pr-1 pb-1.5 pl-1 text-right last:pr-4";
const muted = (text: string) => text === UNKNOWN && "font-normal text-ink-muted";

/**
 * A few figures of each shop and of the shops together, as one table: a row per shop from sm up.
 * A phone has no room for that many columns with the shops' whole names, so there the shops are
 * the columns and every figure has its label over it.
 */
export function MeasureTable({ caption, shops, together, measures }: { caption: string; shops: readonly string[]; together: string; measures: readonly Measure[] }) {
  return (
    <>
      <table className="num w-full table-fixed border-separate border-spacing-0 rounded-card border border-line bg-surface max-sm:hidden">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(HEAD, "text-left text-ink-muted")}>
              Tienda
            </th>
            {measures.map((m) => (
              <th key={m.label} scope="col" className={cn(HEAD, "text-right text-ink-muted")}>
                {m.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shops.map((shop, i) => (
            <tr key={shop} className="h-9">
              <th scope="row" className={cn(CELL, "text-left font-semibold")}>
                {shop}
              </th>
              {measures.map((m) => (
                <td key={m.label} className={cn(CELL, "text-right", muted(m.cells[i]))}>
                  {m.cells[i]}
                </td>
              ))}
            </tr>
          ))}
          <tr className="h-9 font-bold">
            <th scope="row" className={cn(CELL, "text-left font-bold")}>
              {together}
            </th>
            {measures.map((m) => (
              <td key={m.label} className={cn(CELL, "text-right", muted(m.total))}>
                {m.total}
              </td>
            ))}
          </tr>
        </tbody>
      </table>

      <table className="num w-full table-fixed border-separate border-spacing-0 rounded-card border border-line bg-surface sm:hidden">
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col span={shops.length} />
          <col className="w-23" />
        </colgroup>
        <thead>
          <tr>
            {shops.map((shop) => (
              <th key={shop} scope="col" className={cn(NARROW, "pt-2 align-bottom text-sm font-semibold wrap-break-word text-ink-muted")}>
                {shop}
              </th>
            ))}
            <th scope="col" className={cn(NARROW, "pt-2 align-bottom text-sm font-semibold")}>
              {together}
            </th>
          </tr>
        </thead>
        {measures.map((m) => (
          <tbody key={m.label}>
            <tr>
              <th scope="rowgroup" colSpan={shops.length + 1} className="border-t border-line px-4 pt-1.5 text-left text-sm font-normal text-ink-muted">
                {m.label}
              </th>
            </tr>
            <tr>
              {m.cells.map((text, i) => (
                <td key={shops[i]} className={cn(NARROW, muted(text))}>
                  {text}
                </td>
              ))}
              <td className={cn(NARROW, "font-bold", muted(m.total))}>{m.total}</td>
            </tr>
          </tbody>
        ))}
      </table>
    </>
  );
}
