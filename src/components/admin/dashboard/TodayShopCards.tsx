import { Card } from "@/components/ui/Card";
import { marginPercent } from "@/lib/admin/dashboard";
import type { DashboardDayDto, SalesTotalsDto } from "@/lib/admin/types";
import { cn } from "@/lib/cn";
import { formatEur, formatInt, formatPercentWhole } from "@/lib/money";
import type { Shop } from "@/lib/shops";

type SalesFigures = Pick<SalesTotalsDto, "revenue" | "tickets" | "avg_basket" | "gross_margin_eur">;

const HEAD_CELL = "px-2 py-2 font-semibold first:pl-3 last:pr-3 sm:px-4 sm:first:pl-4 sm:last:pr-4";
const CELL = "px-2 py-3 text-right first:pl-3 last:pr-3 sm:px-4 sm:first:pl-4 sm:last:pr-4";

/**
 * §S7 for today: revenue, tickets, average basket and gross margin per shop and combined, as one
 * table so the three shops compare at a glance (phones drop the average basket and the margin %).
 * Before the first sale it says so instead of showing rows of zeros.
 */
export function TodayShopCards({ day, shops }: { day: DashboardDayDto; shops: readonly Shop[] }) {
  if (day.total.tickets === 0) return <Card className="p-4 text-ink-muted">Todavía no hay ventas hoy.</Card>;

  const rows: Array<{ key: string; label: string; figures: SalesFigures; margin: number | null }> = [
    ...shops.map((shop) => ({ key: String(shop.id), label: shop.name, figures: day.byShop[shop.id], margin: marginPercent(day.byShop[shop.id]) })),
    { key: "total", label: "Total", figures: day.total, margin: day.total.gross_margin_percent },
  ];
  return (
    <Card>
      <table className="w-full border-collapse text-base">
        <caption className="sr-only">Ventas del día por tienda</caption>
        <thead>
          <tr className="border-b border-line text-sm text-ink-muted">
            <th scope="col" className={cn(HEAD_CELL, "text-left")}>
              Tienda
            </th>
            <th scope="col" className={cn(HEAD_CELL, "text-right")}>
              Ventas
            </th>
            <th scope="col" className={cn(HEAD_CELL, "text-right")}>
              Tickets
            </th>
            <th scope="col" className={cn(HEAD_CELL, "text-right max-sm:hidden")}>
              Ticket medio
            </th>
            <th scope="col" className={cn(HEAD_CELL, "text-right")}>
              Margen
            </th>
          </tr>
        </thead>
        <tbody className="num">
          {rows.map(({ key, label, figures, margin }) => (
            <tr key={key} className={key === "total" ? "font-bold" : "border-b border-line"}>
              <th scope="row" className="px-2 py-3 text-left font-semibold first:pl-3 sm:px-4 sm:first:pl-4">
                {label}
              </th>
              <td className={cn(CELL, "cartel sm:text-2xl")}>{formatEur(figures.revenue)}</td>
              <td className={CELL}>{formatInt(figures.tickets)}</td>
              <td className={cn(CELL, "max-sm:hidden")}>{formatEur(figures.avg_basket)}</td>
              <td className={CELL}>
                {formatEur(figures.gross_margin_eur)}
                {margin !== null && <span className="ml-2 text-sm font-semibold text-ink-muted max-sm:hidden">{formatPercentWhole(margin)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
