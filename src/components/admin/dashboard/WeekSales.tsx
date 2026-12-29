"use client";

import { Scale } from "lucide-react";
import { useState } from "react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { isQuiet, missingDay, WEEK_MEASURES, weekTable, type DashboardSales, type WeekMeasure } from "@/lib/admin/dashboard";
import { keepTogether } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";

/** The last cell a phone shows is the total's: there the figures end 12 px from the edge. */
const EDGES = "px-2 max-sm:px-0.5 first:pl-4 last:pr-4 max-sm:first:pl-3";
const HEAD = `h-9 text-sm font-semibold ${EDGES}`;
const CELL = `h-9 border-t border-line ${EDGES}`;
const muted = (text: string) => isQuiet(text) && "font-normal text-ink-muted";
/** "total al cerrar" is "al cerrar" on a phone. */
const Words = ({ text }: { text: string }) =>
  text === "total al cerrar" ? (
    <>
      <span className="max-sm:hidden">total </span>al cerrar
    </>
  ) : (
    text
  );
const longDay = new Intl.DateTimeFormat("es-ES", { weekday: "long", timeZone: "UTC" });

/**
 * The last seven days by shop, in sales, margin or tickets. On a phone the last column gives way.
 * `dayClose`: the way to Cierre, while it is switched on: under the week, to the day nobody closed.
 */
export function WeekSales({ sales, dayClose }: { sales: DashboardSales; dayClose: string | null }) {
  const [by, setBy] = useState<WeekMeasure>("revenue");
  const table = weekTable(sales, by);
  const measure = WEEK_MEASURES.find((m) => m.value === by)?.label ?? "";
  if (table.rows.length === 0) return null;
  const owed = dayClose === null ? null : missingDay(sales);
  return (
    <section aria-labelledby="week-heading">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="week-heading" className="text-xl font-bold">
          Últimos 7 días
        </h2>
        <SegmentedControl label="Qué se muestra" value={by} onChange={setBy} options={[...WEEK_MEASURES]} className="max-sm:w-full max-sm:[&>button]:flex-1" />
      </div>
      <table className="num w-full table-fixed border-separate border-spacing-0 rounded-card border border-line bg-surface max-sm:text-sm">
        <caption className="sr-only">Los últimos 7 días por tienda. {measure}</caption>
        <colgroup>
          <col className="w-15.5 sm:w-auto" />
          {sales.shops.map((s) => (
            <col key={s.id} />
          ))}
          <col className="w-20 sm:w-auto" />
          <col className="max-sm:hidden" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={cn(HEAD, "text-left text-ink-muted")}>
              Día
            </th>
            {sales.shops.map((s) => (
              <th key={s.id} scope="col" className={cn(HEAD, "text-right wrap-break-word text-ink-muted")}>
                {s.name}
              </th>
            ))}
            <th scope="col" className={cn(HEAD, "text-right max-sm:pr-3")}>
              {table.totalHead}
            </th>
            <th scope="col" className={cn(HEAD, "text-right text-ink-muted max-sm:hidden")}>
              {table.besideHead}
            </th>
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.day}>
              <th scope="row" className={cn(CELL, "text-left font-semibold whitespace-nowrap")}>
                <span className="max-sm:hidden">{row.label}</span>
                <span className="sm:hidden">{row.short}</span>
              </th>
              {row.closed === null ? (
                <>
                  {row.cells.map((text, i) => (
                    <td key={sales.shops[i].id} className={cn(CELL, "text-right", muted(text))}>
                      <Words text={text} />
                    </td>
                  ))}
                  <td className={cn(CELL, "text-right font-bold max-sm:pr-3", muted(row.total))}>{row.total}</td>
                  <td className={cn(CELL, "text-right max-sm:hidden", muted(row.beside))}>{row.beside}</td>
                </>
              ) : (
                <>
                  <td colSpan={row.cells.length + 1} className={cn(CELL, "pl-6 text-left text-ink-muted max-sm:pl-3")}>
                    {row.closed}
                  </td>
                  <td className={cn(CELL, "max-sm:hidden")} />
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {table.notes.length > 0 && <p className="num mt-2 text-sm text-ink-muted">{keepTogether(table.notes.join(" "))}</p>}
      {owed !== null && (
        <ButtonLink href={`${dayClose}?dia=${owed}`} size="lg" icon={<Scale className="size-6" aria-hidden />} className="mt-3 max-sm:w-full">
          Cierre del {longDay.format(new Date(`${owed}T12:00:00Z`))} {Number(owed.slice(8, 10))}
        </ButtonLink>
      )}
    </section>
  );
}
