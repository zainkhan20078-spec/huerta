import { Store, Sigma } from "lucide-react";
import type { ReactNode } from "react";
import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import { REPORT_TIME, type DayCloseShop, type DayCloseView, type ShopSummary } from "@/lib/day-close/types";
import { formatCount, formatEur, formatInt, formatPercent } from "@/lib/money";

/**
 * Revenue, tickets, margin and payment methods per shop and in total: the nightly report's
 * figures. A shop without sales data shows that, never 0 €.
 */

const eur = (cents: number) => formatEur(cents / 100);

function Line({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-sm font-semibold text-ink-muted">{label}</dt>
      <dd className="num text-right">
        {value}
        {note && <span className="num ml-2 text-sm text-ink-muted">{note}</span>}
      </dd>
    </div>
  );
}

function marginNote(s: ShopSummary): string | undefined {
  return s.marginPercent === null ? undefined : formatPercent(s.marginPercent);
}

/** A margin over sales none of which has a cost is unknown, not zero. */
function marginValue(s: ShopSummary): string {
  return s.marginPercent === null && s.revenueCents > 0 ? "s/d" : eur(s.marginCents);
}

function Frame({ name, total, children }: { name: string; total?: boolean; children: ReactNode }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <h3 className="flex items-center gap-2 text-lg font-bold">
        {total ? <Sigma className="size-5 shrink-0 text-primary" aria-hidden /> : <Store className="size-5 shrink-0 text-primary" aria-hidden />}
        {name}
      </h3>
      {children}
    </Card>
  );
}

function Figures({ summary }: { summary: ShopSummary }) {
  return (
    <>
      <p className="num text-3xl font-bold">{eur(summary.revenueCents)}</p>
      <dl className="flex flex-col gap-1">
        <Line label="Tiques" value={formatInt(summary.tickets)} />
        <Line label="Margen bruto" value={marginValue(summary)} note={marginNote(summary)} />
        <Line label="Efectivo" value={eur(summary.cashCents)} />
        <Line label="Tarjeta" value={eur(summary.cardCents)} />
        <Line label="Bizum" value={eur(summary.bizumCents)} />
      </dl>
      {summary.linesWithoutCost > 0 && (
        <p className="num text-sm text-ink-muted">{formatCount(summary.linesWithoutCost, { one: "línea sin coste", other: "líneas sin coste" })}: fuera del margen</p>
      )}
    </>
  );
}

function ShopCard({ shop, summary, openDay }: { shop: DayCloseShop; summary: ShopSummary; openDay: boolean }) {
  return (
    <Frame name={summary.name}>
      {shop.state === "total" ? (
        <>
          <p className="num text-3xl font-bold">{eur(summary.revenueCents)}</p>
          <p className="font-semibold text-warn-ink">Sin datos de ventas por producto</p>
        </>
      ) : shop.state === "missing" ? (
        <p className="text-xl font-bold text-warn-ink">{openDay ? "Sin ventas todavía" : "Sin datos de ventas"}</p>
      ) : shop.state === "closed" ? (
        <p className="text-xl font-bold text-ink-muted">Cerrada{shop.closure ? ` · ${shop.closure}` : ""}</p>
      ) : (
        <Figures summary={summary} />
      )}
    </Frame>
  );
}

export function DaySummary({ view, openDay }: { view: DayCloseView; openDay: boolean }) {
  const { lateSales, summary, shops } = view;
  const missing = shops.filter((s) => s.state === "missing");
  const totalOnly = shops.filter((s) => s.state === "total");
  return (
    <section aria-labelledby="summary-heading" className="flex flex-col gap-3">
      <h2 id="summary-heading" className="text-xl font-bold">
        Caja del día
      </h2>
      {lateSales.tickets > 0 && (
        <Notice tone="warn" title="Este día ha cambiado después del cierre">
          <span className="num">
            {formatCount(lateSales.tickets, { one: "tique", other: "tiques" })} ({eur(lateSales.totalCents)}) {lateSales.tickets === 1 ? "llegó" : "llegaron"}{" "}
            después de las {REPORT_TIME}: el mensaje de cierre no {lateSales.tickets === 1 ? "lo" : "los"} incluía.
            {lateSales.laterDayTickets > 0 &&
              ` ${formatCount(lateSales.laterDayTickets, { one: "llegó", other: "llegaron" })} ya otro día (venta sin conexión).`}
          </span>
        </Notice>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summary.shops.map((s, i) => (
          <ShopCard key={shops[i].id} shop={shops[i]} summary={s} openDay={openDay} />
        ))}
        <Frame name={summary.total.name} total>
          {missing.length === shops.length ? (
            <p className="text-xl font-bold text-warn-ink">Sin datos de ventas</p>
          ) : (
            <>
              <Figures summary={summary.total} />
              {missing.length > 0 && (
                <p className="text-sm font-semibold text-warn-ink">
                  Sin {missing.map((s) => s.name).join(", ")}: {openDay ? "sin ventas todavía" : "sin datos de ventas"}
                </p>
              )}
              {totalOnly.length > 0 && (
                <p className="text-sm font-semibold text-warn-ink">Margen y tiques sin {totalOnly.map((s) => s.name).join(", ")}: solo dio el total</p>
              )}
            </>
          )}
        </Frame>
      </div>
    </section>
  );
}
