import { sold, todayState } from "@/lib/admin/dashboard";
import type { DashboardDto } from "@/lib/admin/dashboard";
import { PriceMismatches } from "./PriceMismatches";
import { TodaySales, type NextSteps } from "./TodaySales";
import { UnloadingLink } from "./UnloadingLink";
import { WeekSales } from "./WeekSales";

/**
 * The owner's day at a glance, under the transfers that wait for a decision (the page puts them
 * first): today's sales as a sum, what else needs a look beside it, and the week.
 * `showMismatches`: they are switched on in "Funciones". `nothingWaits`: said last, below the tables.
 */
export function DashboardScreen({ data, showMismatches, nothingWaits, next }: { data: DashboardDto; showMismatches: boolean; nothingWaits: boolean; next: NextSteps }) {
  return (
    <div className="flex flex-col gap-8">
      {/* From 1152 px what else needs a look stands beside the day and the week, however long it is. */}
      <div className="grid gap-8 min-[72rem]:grid-cols-[minmax(0,62rem)_22.5rem] min-[72rem]:grid-rows-[auto_1fr] min-[72rem]:gap-x-10">
        <TodaySales sales={data} next={next} />
        <div className="grid content-start gap-8 md:max-[71.99rem]:grid-cols-2 md:max-[71.99rem]:gap-x-10 min-[72rem]:row-span-2">
          <UnloadingLink draftCount={data.draftCount} />
          {showMismatches && todayState(data).kind !== "closed" && <PriceMismatches mismatches={data.priceMismatches} shops={data.shops} sold={sold(data.days[0])} />}
        </div>
        <div className="max-w-[62rem]">
          <WeekSales sales={data} />
        </div>
      </div>
      {nothingWaits && <p className="text-ink-muted">No hay traspasos pendientes.</p>}
    </div>
  );
}
