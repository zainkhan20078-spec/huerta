import { Boxes, Scale } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { beforeFirstSale, dayMeasures, daySum, firstRecord, todayNotes, todaySentence, todayState, togetherHead, type DashboardSales, type Measure } from "@/lib/admin/dashboard";
import { keepTogether } from "@/lib/admin/figures";
import { formatLongDayEs } from "@/lib/time";
import { RefreshButton } from "../RefreshButton";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { SlateSum } from "../sum/SlateSum";
import { FirstDay } from "./FirstDay";
import { MeasureTable } from "./MeasureTable";

/** Where closing the day goes on; a screen that is switched off is not offered. */
export interface NextSteps {
  dayClose: string | null;
  buying: string | null;
}

/**
 * "Hoy": the day's sales as the sum of the shops, what they are made of, and the two steps of the
 * evening. Before the first sale there is no sum: last week's figures and yesterday's. On a
 * closed day, why, and the last day of trade.
 */
export function TodaySales({ sales, next, draftCount, scanning }: { sales: DashboardSales; next: NextSteps; draftCount: number; scanning: boolean }) {
  const head = {
    title: `Hoy, ${formatLongDayEs(sales.today)}`,
    titleId: "today-heading",
    english: SCREENS_IN_ENGLISH.dashboard,
    wideKeys: <RefreshButton />,
  };
  if (firstRecord(sales) === null) {
    return (
      <section aria-labelledby="today-heading">
        <ScreenHead {...head} />
        <FirstDay draftCount={draftCount} scanning={scanning} />
      </section>
    );
  }
  const state = todayState(sales);
  const day = state.kind === "sold" ? state.day : state.kind === "closed" ? state.last : null;
  const measures: Measure[] = state.kind === "not_yet" ? beforeFirstSale(sales) : day === null ? [] : dayMeasures(sales, day);
  const notes = todayNotes(sales, measures);
  const names = sales.shops.map((s) => s.name);
  const shown = state.kind === "not_yet" ? sales.days[0] : day;
  // Before the first sale neither is the next step; on a closed day there is nothing to close.
  const dayClose = state.kind === "sold" ? next.dayClose : null;
  const buying = state.kind === "not_yet" ? null : next.buying;

  return (
    <section aria-labelledby="today-heading">
      <ScreenHead {...head} lead={<p className="num text-ink-muted">{keepTogether(todaySentence(sales))}</p>} />
      {day !== null && (
        <div className="mt-4">
          <SlateSum label={state.kind === "sold" ? "Ventas de hoy" : "Ventas del último día"} sums={[daySum(sales, day)]} />
        </div>
      )}
      {measures.length > 0 && (
        <div className="mt-3">
          <MeasureTable caption="Las ventas por tienda" shops={names} together={togetherHead(sales, shown ?? sales.days[0])} measures={measures} />
        </div>
      )}
      {notes.length > 0 && <p className="num mt-2 text-sm text-ink-muted">{keepTogether(notes.join(" "))}</p>}
      {(dayClose !== null || buying !== null) && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {dayClose !== null && <p className="text-ink-muted max-sm:w-full sm:mr-1">Al cerrar las tiendas:</p>}
          {dayClose !== null && (
            <ButtonLink href={dayClose} variant="primary" size="lg" icon={<Scale className="size-6" aria-hidden />} className="max-sm:w-full">
              Cierre del día
            </ButtonLink>
          )}
          {buying !== null && (
            <ButtonLink href={buying} size="lg" icon={<Boxes className="size-6" aria-hidden />} className="max-sm:w-full">
              Compra para mañana
            </ButtonLink>
          )}
        </div>
      )}
    </section>
  );
}
