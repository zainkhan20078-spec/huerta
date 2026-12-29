import { CalendarDays, Tag, Truck } from "lucide-react";
import { SCALE_LISTS_ID } from "@/components/admin/unloading/ScalePriceLists";
import { RESUMEN_TITLE } from "@/lib/closing/price-words";
import { firstRecord, sold, todayState, type DashboardDto } from "@/lib/admin/dashboard";
import { CLOSING_DAYS_HREF } from "@/lib/closing-days";
import type { ClosingLines } from "@/lib/day-close/closing-lines";
import { formatCount } from "@/lib/money";
import { DeskLink } from "./DeskLink";
import { PriceMismatches } from "./PriceMismatches";
import { ShopClosings } from "./ShopClosings";
import { TodaySales, type NextSteps } from "./TodaySales";
import { WeekSales } from "./WeekSales";

/**
 * The owner's day at a glance, under the transfers that wait for a decision (the page puts them
 * first): today's sales as a sum, what else needs a look beside it, and the week.
 * `showMismatches`: they are switched on in "Funciones". `nothingWaits`: said last, below the tables.
 */
export function DashboardScreen({ data, showMismatches, nothingWaits, scanning, next, closings, scale }: { scale?: { lines: string[]; late: boolean }; closings?: ClosingLines | null; data: DashboardDto; showMismatches: boolean; nothingWaits: boolean; scanning: boolean; next: NextSteps }) {
  const first = firstRecord(data);
  const tills = data.days[0].shops.filter((d) => d.sells_on === "till").length;
  return (
    <div className="flex flex-col gap-8">
      {closings && <ShopClosings closings={closings} />}
      {/* From 1152 px what else needs a look stands beside the day and the week, however long it is. */}
      <div className="grid gap-8 min-[72rem]:grid-cols-[minmax(0,62rem)_22.5rem] min-[72rem]:grid-rows-[auto_1fr] min-[72rem]:gap-x-10">
        <TodaySales sales={data} next={next} draftCount={data.draftCount} scanning={scanning} />
        <div className="grid content-start gap-8 md:max-[71.99rem]:grid-cols-2 md:max-[71.99rem]:gap-x-10 min-[72rem]:row-span-2">
          {/* On the first day its key is the screen's only one, under the title. */}
          {first !== null && (
            <DeskLink
              href="/admin/unloading"
              icon={<Truck className="size-7 shrink-0" aria-hidden />}
              title="Descarga y precios"
              lines={[data.draftCount === 0 ? "Nada pendiente de publicar" : `${formatCount(data.draftCount, { one: "producto pendiente", other: "productos pendientes" })} de publicar`]}
            />
          )}
          {scale && scale.lines.length > 0 && (
            <DeskLink href={`/admin/unloading#${SCALE_LISTS_ID}`} icon={<Tag className="size-7 shrink-0" aria-hidden />} title={RESUMEN_TITLE} lines={scale.lines} tone={scale.late ? "warn" : undefined} />
          )}
          {data.closingDaysUnset && (
            <DeskLink href={CLOSING_DAYS_HREF} icon={<CalendarDays className="size-7 shrink-0" aria-hidden />} title="Días de cierre" lines={["Di qué días cierra cada tienda"]} />
          )}
          {/* With no till on there is no price to have charged otherwise. */}
          {showMismatches && first !== null && tills > 0 && todayState(data).kind !== "closed" && (
            <PriceMismatches mismatches={data.priceMismatches} shops={data.shops} sold={sold(data.days[0])} everyShop={tills === data.shops.length} />
          )}
        </div>
        <div className="max-w-[62rem]">
          <WeekSales sales={data} dayClose={next.dayClose} />
        </div>
      </div>
      {nothingWaits && <p className="text-ink-muted">No hay traspasos pendientes.</p>}
    </div>
  );
}
