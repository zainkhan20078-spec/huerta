import { Boxes } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { closureReason } from "@/lib/calendar-names";
import { NOT_OPENED_NAME } from "@/lib/closing-days";
import { purchaseDays, purchaseHref } from "@/lib/purchase/day";
import type { PurchaseView } from "@/lib/purchase/types";
import { dateLine, purchaseTitle, shortDate } from "@/lib/purchase/words";
import { daysBetween, formatLongDayEs } from "@/lib/time";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { CountedDays } from "./CountedDays";
import { PurchaseDayKey } from "./PurchaseDayKey";
import { PurchaseWarnings } from "./PurchaseWarnings";

/** The shops do not open that day: why, and the next list there is. */
export function ClosedPurchase({ view, problem }: { view: PurchaseView; problem: string | null }) {
  const ahead = daysBetween(view.today, view.day);
  const when = ahead === 0 ? "Hoy no hay compra" : ahead === 1 ? "Mañana no hay compra" : "No hay compra ese día";
  const next = view.nextOpenDay;
  // The figures only reach a few days ahead.
  const within = next !== null && purchaseDays(view.today).includes(next);
  return (
    <>
      <ScreenHead title={purchaseTitle(view.day, view.today)} lead={<p className="num text-ink-muted">{dateLine(view.day)}</p>} english={SCREENS_IN_ENGLISH.purchaseClosed} keys={<PurchaseDayKey view={view} />} />
      <PurchaseWarnings warnings={problem === null ? [] : [{ text: problem }]} className="mt-3" />
      <div className="mt-5 flex flex-col items-start gap-4">
        <div>
          <p className="text-lg">
            {when}: {view.closed === NOT_OPENED_NAME ? "no abre ninguna tienda" : `las tiendas cierran por ${closureReason(view.closed ?? "")}`}.
          </p>
          {next !== null && <p className="num mt-1 text-ink-muted">La próxima es la del {formatLongDayEs(next)}.</p>}
        </div>
        {within && (
          <ButtonLink href={purchaseHref(next, new Date(view.asOf))} variant="primary" size="lg" icon={<Boxes className="size-6" aria-hidden />}>
            Ver la compra del {shortDate(next)}
          </ButtonLink>
        )}
        {next !== null && <CountedDays days={view.countedDays.filter((d) => d.date >= view.day)} bought={next} today={view.today} // Phones: from the next open day on, five columns.
            className="w-full max-w-[62rem] max-sm:[&>li:nth-last-child(5)]:border-l-0 max-sm:[&>li:nth-last-child(n+6)]:hidden" />}
      </div>
    </>
  );
}
