import { Store } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { marginPercent } from "@/lib/admin/dashboard";
import type { DashboardDayDto, SalesTotalsDto } from "@/lib/admin/types";
import { formatEur, formatInt, formatPercent } from "@/lib/money";
import type { Shop } from "@/lib/shops";

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm font-semibold text-ink-muted">{label}</dt>
      <dd className="num text-xl font-bold">
        {value}
        {sub && <span className="num ml-2 text-sm text-ink-muted">{sub}</span>}
      </dd>
    </div>
  );
}

type SalesFigures = Pick<SalesTotalsDto, "revenue" | "tickets" | "gross_margin_eur">;

/** Phones: one compact table, a row per shop plus the total, so the whole day fits on screen. */
function TodayTable({ day, shops }: { day: DashboardDayDto; shops: readonly Shop[] }) {
  const rows: Array<{ key: string; label: string; figures: SalesFigures }> = [
    ...shops.map((shop) => ({ key: String(shop.id), label: shop.name, figures: day.byShop[shop.id] })),
    { key: "total", label: "Total", figures: day.total },
  ];
  return (
    <Card className="sm:hidden">
      <table className="w-full border-collapse text-base">
        <caption className="sr-only">Ventas de hoy por tienda</caption>
        <thead>
          <tr className="border-b border-line text-sm text-ink-muted">
            <th scope="col" className="px-2 py-2 first:pl-3 last:pr-3 text-left font-semibold">
              Tienda
            </th>
            <th scope="col" className="px-2 py-2 first:pl-3 last:pr-3 text-right font-semibold">
              Ventas
            </th>
            <th scope="col" className="px-2 py-2 first:pl-3 last:pr-3 text-right font-semibold">
              Tickets
            </th>
            <th scope="col" className="px-2 py-2 first:pl-3 last:pr-3 text-right font-semibold">
              Margen
            </th>
          </tr>
        </thead>
        <tbody className="num">
          {rows.map(({ key, label, figures }) => (
            <tr key={key} className={key === "total" ? "font-bold" : "border-b border-line"}>
              <th scope="row" className="px-2 py-3 first:pl-3 last:pr-3 text-left font-semibold">
                {label}
              </th>
              <td className="px-2 py-3 first:pl-3 last:pr-3 text-right">{formatEur(figures.revenue)}</td>
              <td className="px-2 py-3 first:pl-3 last:pr-3 text-right">{formatInt(figures.tickets)}</td>
              <td className="px-2 py-3 first:pl-3 last:pr-3 text-right">{formatEur(figures.gross_margin_eur)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** From sm up: a card per shop with revenue, tickets, average basket and margin, then the total. */
function TodayCards({ day, shops }: { day: DashboardDayDto; shops: readonly Shop[] }) {
  const total = day.total;
  return (
    <div className="hidden flex-col gap-3 sm:flex">
      <div className="grid grid-cols-3 gap-3">
        {shops.map((shop) => {
          const row = day.byShop[shop.id];
          const pct = marginPercent(row);
          return (
            <Card key={shop.id} className="flex flex-col gap-3 p-4">
              <h3 className="flex items-center gap-2 text-lg font-bold">
                <Store className="size-5 text-primary" aria-hidden />
                {shop.name}
              </h3>
              <p className="num text-3xl font-bold">{formatEur(row.revenue)}</p>
              <dl className="grid grid-cols-2 gap-3">
                <Metric label="Tickets" value={formatInt(row.tickets)} />
                <Metric label="Ticket medio" value={formatEur(row.avg_basket)} />
                <Metric label="Margen bruto" value={formatEur(row.gross_margin_eur)} sub={pct === null ? undefined : formatPercent(pct)} />
              </dl>
            </Card>
          );
        })}
      </div>
      <Card className="flex items-center justify-between gap-3 p-4">
        <div>
          <h3 className="text-lg font-bold">Total 3 tiendas</h3>
          <p className="num text-3xl font-bold">{formatEur(total.revenue)}</p>
        </div>
        <dl className="grid grid-cols-3 gap-4">
          <Metric label="Tickets" value={formatInt(total.tickets)} />
          <Metric label="Ticket medio" value={formatEur(total.avg_basket)} />
          <Metric
            label="Margen bruto"
            value={formatEur(total.gross_margin_eur)}
            sub={total.gross_margin_percent === null ? undefined : formatPercent(total.gross_margin_percent)}
          />
        </dl>
      </Card>
    </div>
  );
}

/** §S7 for today: tickets, revenue, average basket and gross margin € per shop and combined. */
export function TodayShopCards({ day, shops }: { day: DashboardDayDto; shops: readonly Shop[] }) {
  return (
    <>
      <TodayTable day={day} shops={shops} />
      <TodayCards day={day} shops={shops} />
    </>
  );
}
