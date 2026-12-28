import { Notice } from "@/components/ui/Notice";
import { isCatchingUp, sold, todayState } from "@/lib/admin/dashboard";
import type { DashboardDto } from "@/lib/admin/types";
import { cn } from "@/lib/cn";
import { PendingTransfers } from "./PendingTransfers";
import { PriceMismatches } from "./PriceMismatches";
import { TodaySales, type NextSteps } from "./TodaySales";
import { UnloadingLink } from "./UnloadingLink";
import { WeekSales } from "./WeekSales";

/**
 * The owner's day at a glance. What waits for a decision comes first; then today's sales as a
 * sum, what else needs a look beside it, and the week. `show`: what is switched on in "Funciones".
 */
export function DashboardScreen({ data, show, next, demo }: { data: DashboardDto; show: { transfers: boolean; priceMismatches: boolean }; next: NextSteps; demo: boolean }) {
  const { today, shops, pendingTransfers } = data;
  const waiting = show.transfers && pendingTransfers.length > 0;
  // Always in the same place of the tree, so approving the last one does not take its message with it.
  const transfers = show.transfers && <PendingTransfers transfers={pendingTransfers} shops={shops} today={today} />;
  return (
    <div className="flex flex-col gap-8">
      {demo && isCatchingUp(data) && (
        <div className="max-w-[40rem]">
          <Notice tone="info" title="La demo se está poniendo al día">
            <p>Se están generando las ventas de los últimos días. Pulsa «Actualizar» en unos segundos.</p>
            <p lang="en" className="text-sm text-ink-muted">
              The demo is catching up: the last days’ sales are being generated. Press “Actualizar” in a few seconds.
            </p>
          </Notice>
        </div>
      )}
      {/* With none pending the sentence goes last (order), below the tables. */}
      {transfers && <div className={cn(!waiting && "order-last")}>{transfers}</div>}
      {/* From 1152 px what else needs a look stands beside the day and the week, however long it is. */}
      <div className="grid gap-8 min-[72rem]:grid-cols-[minmax(0,62rem)_22.5rem] min-[72rem]:grid-rows-[auto_1fr] min-[72rem]:gap-x-10">
        <TodaySales sales={data} next={next} />
        <div className="grid content-start gap-8 md:max-[71.99rem]:grid-cols-2 md:max-[71.99rem]:gap-x-10 min-[72rem]:row-span-2">
          <UnloadingLink draftCount={data.draftCount} />
          {show.priceMismatches && todayState(data).kind !== "closed" && <PriceMismatches mismatches={data.priceMismatches} shops={shops} sold={sold(data.days[0])} />}
        </div>
        <div className="max-w-[62rem]">
          <WeekSales sales={data} />
        </div>
      </div>
    </div>
  );
}
