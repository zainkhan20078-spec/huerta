import { ShoppingCart } from "lucide-react";
import type { Metadata } from "next";
import { DayPicker, DAY_CLOSE_PATH } from "@/components/admin/day-close/DayPicker";
import { DaySummary } from "@/components/admin/day-close/DaySummary";
import { Incidents } from "@/components/admin/day-close/Incidents";
import { ProductTable } from "@/components/admin/day-close/ProductTable";
import { Verdict } from "@/components/admin/day-close/Verdict";
import { RefreshButton } from "@/components/admin/RefreshButton";
import { Badge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Notice } from "@/components/ui/Notice";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { loadDayClose } from "@/lib/day-close/data";
import { defaultCloseDay, longDay, parseDayParam, YESTERDAY_UNTIL_HOUR } from "@/lib/day-close/day";
import { REPORT_TIME } from "@/lib/day-close/types";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { getServiceClient } from "@/lib/supabase/server";
import { formatTimeMadrid, madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Cierre del día" };

/**
 * Read-only: does one day add up, per shop and per product, to the gram. ?dia=YYYY-MM-DD
 * (default today, Europe/Madrid; before 06:00 yesterday). A failed read throws to
 * src/app/admin/error.tsx.
 */
export default async function DayClosePage({ searchParams }: { searchParams: Promise<{ dia?: string | string[] }> }) {
  const { dia } = await searchParams;
  await requireOwnerPage(typeof dia === "string" && dia !== "" ? `${DAY_CLOSE_PATH}?dia=${encodeURIComponent(dia)}` : DAY_CLOSE_PATH);

  const now = new Date();
  const today = madridToday(now);
  const defaultDay = defaultCloseDay(now);
  const { day, problem } = parseDayParam(dia, today, defaultDay);
  const isToday = day === today;
  const view = await loadDayClose(getServiceClient(), day, { openDay: isToday });

  return (
    <div className="flex flex-col gap-6 pb-8">
      <section aria-labelledby="day-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="day-heading" className="text-xl font-bold">
              Cierre del día · <span className="num">{longDay(day)}</span>
            </h2>
            <Badge tone={isToday ? "warn" : "neutral"}>{isToday ? "Día abierto" : "Día cerrado"}</Badge>
          </div>
          <RefreshButton />
        </div>
        <DayPicker day={day} today={today} defaultDay={defaultDay} />
      </section>

      {problem !== null && <Notice tone="warn">{problem}</Notice>}
      {day !== today && day === defaultDay && (dia === undefined || dia === "") && (
        <Notice tone="info">Antes de las {YESTERDAY_UNTIL_HOUR}:00 se abre el cierre de ayer; para hoy, toca «Hoy».</Notice>
      )}
      {isToday && (
        <Notice tone="warn" title="El día todavía está abierto">
          <span className="num">
            Las cifras son de las {formatTimeMadrid(now)} y cambian con cada venta, merma o traspaso.
            {formatTimeMadrid(now) >= REPORT_TIME ? ` El mensaje de cierre de las ${REPORT_TIME} ya no recoge lo que entre ahora.` : ""}
          </span>
        </Notice>
      )}

      {view.closingDaysUnset && (
        <Notice tone="info" title="Di qué días cierra cada tienda" action={<ButtonLink href="/admin/ajustes#cierre-semanal">Elegir los días</ButtonLink>}>
          Sin eso, un día de descanso se lee como un día sin datos de ventas.
        </Notice>
      )}

      <Verdict view={view} openDay={isToday} />
      <DaySummary view={view} openDay={isToday} />
      <Incidents view={view} />
      <ProductTable view={view} />
      {/* The day is closed: next, what to buy for tomorrow. */}
      {isOn(await pageFeatureOverrides(), "tomorrow_buying") && (
        <ButtonLink href="/admin/compra" variant="primary" size="xl" icon={<ShoppingCart className="size-6" aria-hidden />} className="self-start">
          Compra para mañana
        </ButtonLink>
      )}
    </div>
  );
}
