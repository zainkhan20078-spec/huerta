import { closureReason } from "@/lib/calendar-names";
import { PURCHASE_PATH, purchaseDays, purchaseHref } from "@/lib/purchase/day";
import type { PurchaseView } from "@/lib/purchase/types";
import { dateLine } from "@/lib/purchase/words";
import { daysBetween } from "@/lib/time";
import { DayDialog, type DayChoice } from "../DayDialog";

/** The calendar key of the buying screen: today and the five days after it, with their fiestas and closures. */
export function PurchaseDayKey({ view }: { view: PurchaseView }) {
  const days = purchaseDays(view.today).map((day): DayChoice => {
    const event = view.calendar.find((c) => c.date === day);
    const ahead = daysBetween(view.today, day);
    return {
      day,
      // While he writes, which day opens depends on more than the hour: every key names its day.
      href: view.order?.writing ? `${PURCHASE_PATH}?dia=${day}` : purchaseHref(day, new Date(view.asOf)),
      label: `${ahead === 0 ? "Hoy, " : ahead === 1 ? "Mañana, " : ""}${ahead < 2 ? dateLine(day).toLowerCase() : dateLine(day)}`,
      note: event === undefined ? undefined : event.closed ? `Cerrado por ${closureReason(event.names[0])}` : event.names[0].split(" – ")[0],
    };
  });
  return <DayDialog key={view.day} title="Comprar para" days={days} shown={view.day} />;
}
