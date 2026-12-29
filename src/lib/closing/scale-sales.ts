import { formatEur } from "@/lib/money";
import type { TillEvent, TillEventPayload } from "./events";
import { takingsOf } from "./questions";
import type { StepProgress } from "./status";
import type { ClosingDay, ClosingInfo } from "./types";

/** "Ventas de la balanza" in the merged day, and how far it is. Pure. (E) */

type Payload = TillEventPayload<"scale_sales">;

/** The day of the total a scale still held: the last one before this. */
function heldDay(scaleNo: number, payload: Payload, info: Pick<ClosingInfo, "scale_totals">): string | null {
  const days = info.scale_totals.filter((t) => t.scale_no === scaleNo && !t.unused && t.day < payload.day_from).map((t) => t.day);
  return days.sort().at(-1) ?? null;
}

/** One total may stand for several days: it is each one's. The one made last takes the place of the others. */
export function mergeScaleSales(day: ClosingDay, event: TillEvent, info: Pick<ClosingInfo, "scale_totals">): ClosingDay {
  if (event.kind !== "scale_sales") return day;
  const { event_id: id, occurred_at: made_at, payload } = event;
  const before = day.booking;
  if (before !== null && (before.id === id || Date.parse(before.made_at) > Date.parse(made_at))) return day;
  const scales = payload.scales.map((s) => {
    const used = "printed_total" in s ? s : null;
    return {
      scale_no: s.scale_no,
      unused: used === null,
      printed_total: used?.printed_total ?? null,
      was_reset: used?.was_reset ?? null,
      deducts_day: used?.deducts ? heldDay(s.scale_no, payload, info) : null,
    };
  });
  const gone = payload.scales.some((s, i) => "deducts" in s && s.deducts === true && scales[i].deducts_day === null);
  return {
    ...day,
    booking: {
      id,
      day_from: payload.day_from,
      day_to: event.day,
      has_products: payload.scales.some((s) => "products" in s && s.products !== undefined),
      made_at,
      takings: gone ? null : takingsOf(payload, info),
      earlier: before === null ? [] : [...before.earlier, { takings: before.takings, made_at: before.made_at }],
      scales,
    },
  };
}

export function scaleSalesProgress({ booking }: ClosingDay): StepProgress {
  if (booking === null) return { status: "todo", figure: null };
  return { status: "done", figure: booking.takings === null ? "apuntado" : formatEur(booking.takings) };
}
