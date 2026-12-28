import { ClipboardList } from "lucide-react";
import type { Metadata } from "next";
import { Coverage } from "@/components/admin/purchase/Coverage";
import { DayChips, PURCHASE_PATH } from "@/components/admin/purchase/DayChips";
import { MarketList } from "@/components/admin/purchase/MarketList";
import { PurchaseTable } from "@/components/admin/purchase/PurchaseTable";
import { RefreshButton } from "@/components/admin/RefreshButton";
import { ClosingDaysSettings } from "@/components/admin/settings/ClosingDaysSettings";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Notice } from "@/components/ui/Notice";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { closingDaysUnset } from "@/lib/closing-days";
import { longDay } from "@/lib/day-close/day";
import { loadPurchase } from "@/lib/purchase/data";
import { parsePurchaseDay } from "@/lib/purchase/day";
import { getServiceClient } from "@/lib/supabase/server";
import { addDays, madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Compra para mañana" };

type Search = Promise<{ dia?: string | string[]; vista?: string | string[] }>;

/**
 * How much of each product to buy for a day: the 04:30 message's calculation
 * (computeForecast), shown product by product. ?dia= (default tomorrow), ?vista=lista for
 * the list to take to the market. It never places an order.
 */
export default async function PurchasePage({ searchParams }: { searchParams: Search }) {
  const { dia, vista } = await searchParams;
  await requireOwnerPage(typeof dia === "string" && dia !== "" ? `${PURCHASE_PATH}?dia=${encodeURIComponent(dia)}` : PURCHASE_PATH);

  const now = new Date();
  const today = madridToday(now);
  const { day, problem } = parsePurchaseDay(dia, today);
  const view = await loadPurchase(getServiceClient(), day, now);
  const tomorrow = addDays(today, 1);
  const dayQuery = day === tomorrow ? "" : `dia=${day}`;
  const href = (extra: string) => `${PURCHASE_PATH}${[dayQuery, extra].filter(Boolean).length > 0 ? `?${[dayQuery, extra].filter(Boolean).join("&")}` : ""}`;

  if (vista === "lista" && view.closed === null) {
    return <MarketList day={day} rows={view.rows} backHref={href("")} />;
  }

  return (
    <div className="flex flex-col gap-6 pb-8">
      <section aria-labelledby="purchase-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="purchase-heading" className="text-xl font-bold">
            {day === tomorrow ? "Compra para mañana" : day === today ? "Compra para hoy" : "Compra"} · <span className="num">{longDay(day)}</span>
          </h2>
          <RefreshButton />
        </div>
        <DayChips day={day} today={today} calendar={view.calendar} />
      </section>

      {problem !== null && <Notice tone="warn">{problem}</Notice>}
      {closingDaysUnset(view.closingDays) && (
        <Notice tone="warn" title="Di qué días cierra cada tienda" action={<ButtonLink href="#cierre-semanal">Elegir los días</ButtonLink>}>
          Sin eso, la media de 7 días cuenta como abiertos los días que una tienda no abre, y la compra sale corta.
        </Notice>
      )}
      {view.closed !== null ? (
        <Notice
          tone="warn"
          title={`Las tiendas cierran ese día (${view.closed}): no hay recomendación`}
          action={
            view.nextOpenDay !== null && view.nextOpenDay <= addDays(today, 5) ? (
              <ButtonLink href={`${PURCHASE_PATH}?dia=${view.nextOpenDay}`}>Ver el siguiente día abierto</ButtonLink>
            ) : undefined
          }
        />
      ) : null}
      <Coverage view={view} />

      {view.closed === null && (
        <>
          <ButtonLink href={href("vista=lista")} variant="primary" size="lg" icon={<ClipboardList className="size-5" aria-hidden />} className="self-start">
            Lista para el mercado
          </ButtonLink>
          <PurchaseTable view={view} />
        </>
      )}

      <ClosingDaysSettings />
    </div>
  );
}
