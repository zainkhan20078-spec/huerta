import { NOTHING } from "@/lib/admin/figures";
import { closingDayAt } from "@/lib/closing/closing-day";
import { formatDateMadrid, formatTimeMadrid } from "@/lib/time";
import type { DayCloseView } from "../types";
import type { EveningColumn } from "./column";

const closingOf = (view: DayCloseView, shop: number) => view.closings?.find((c) => c.shop_id === view.shops[shop].id);

/** Nobody closed with the tablet that day: then no shop forgot it, and the table says it once. */
export const nobodyClosed = (view: DayCloseView): boolean => !view.closings?.some((c) => c.finished_at !== null);

/** "Cerró": the hour each shop closed. One finished on a later day shows that day. */
export const closedColumn: EveningColumn = {
  id: "closed",
  head: "Cerró",
  feature: "close_shop",
  cell: (view, shop) => {
    const closing = closingOf(view, shop);
    if (closing === undefined || view.shops[shop].state === "closed") return { text: NOTHING };
    if (closing.finished_at === null) return nobodyClosed(view) ? { text: NOTHING } : { text: view.openDay ? "sin cerrar" : "Sin cerrar", warn: !view.openDay };
    const at = new Date(closing.finished_at);
    return { text: closingDayAt(at) === view.day ? formatTimeMadrid(at) : `el ${formatDateMadrid(at).slice(0, 5)}` };
  },
  hasClosed: (view, shop) => closingOf(view, shop)?.finished_at != null,
};
