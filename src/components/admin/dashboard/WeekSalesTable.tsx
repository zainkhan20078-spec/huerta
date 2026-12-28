import { Card } from "@/components/ui/Card";
import type { DashboardDayDto } from "@/lib/admin/types";
import { formatCount, formatEur } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

interface WeekProps {
  days: readonly DashboardDayDto[];
  shops: readonly Shop[];
  today: string;
}

function dayLabel(day: string, today: string): string {
  if (day === today) return "Hoy";
  const weekday = WEEKDAY_NAMES_ES[weekdayOf(day)];
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1, 3)} ${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** Phones: one row per day with the total first, then each shop and the margin in four columns. */
function WeekList({ days, shops, today }: WeekProps) {
  return (
    <Card className="sm:hidden">
      <ul aria-label="Ventas de los últimos 7 días" className="flex flex-col divide-y divide-line">
        {days.map((d) => (
          <li key={d.day} className="flex flex-col gap-1.5 px-4 py-3">
            <p className="flex items-baseline justify-between gap-3">
              <span className="num font-semibold">{dayLabel(d.day, today)}</span>
              <span className="num cartel text-2xl">{formatEur(d.total.revenue)}</span>
            </p>
            <dl className="num grid grid-cols-4 gap-x-2 text-sm">
              {shops.map((s) => (
                <div key={s.id} className="min-w-0">
                  <dt className="truncate text-ink-muted">{s.name}</dt>
                  <dd className="font-semibold">{formatEur(d.byShop[s.id].revenue)}</dd>
                </div>
              ))}
              <div className="min-w-0">
                <dt className="truncate text-ink-muted">Margen</dt>
                <dd className="font-semibold">{formatEur(d.total.gross_margin_eur)}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** From sm up: revenue and tickets per shop, combined revenue and gross margin. */
function WeekTable({ days, shops, today }: WeekProps) {
  return (
    <Card className="hidden sm:block">
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Ventas de los últimos 7 días por tienda</caption>
        <thead>
          <tr className="border-b border-line text-sm text-ink-muted">
            <th scope="col" className="px-4 py-3 font-semibold">
              Día
            </th>
            {shops.map((s) => (
              <th key={s.id} scope="col" className="px-4 py-3 text-right font-semibold">
                {s.name}
              </th>
            ))}
            <th scope="col" className="px-4 py-3 text-right font-semibold">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.day} className="border-b border-line last:border-b-0">
              <th scope="row" className="num px-4 py-3 font-semibold">
                {dayLabel(d.day, today)}
              </th>
              {shops.map((s) => {
                const row = d.byShop[s.id];
                return (
                  <td key={s.id} className="px-4 py-3 text-right">
                    <span className="num block">{formatEur(row.revenue)}</span>
                    <span className="num block text-sm text-ink-muted">{formatCount(row.tickets, { one: "ticket", other: "tickets" })}</span>
                  </td>
                );
              })}
              <td className="px-4 py-3 text-right">
                <span className="num block font-bold">{formatEur(d.total.revenue)}</span>
                <span className="num block text-sm text-ink-muted">Margen {formatEur(d.total.gross_margin_eur)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** Last 7 Madrid days, newest first: a list on phones, a table from sm up. */
export function WeekSalesTable(props: WeekProps) {
  return (
    <>
      <WeekList {...props} />
      <WeekTable {...props} />
    </>
  );
}
