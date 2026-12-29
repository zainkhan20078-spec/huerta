import type { TillEvent } from "./events";
import type { StepProgress } from "./status";
import type { ClosingDay } from "./types";

/** "Qué queda" in the merged day, and how far it is. Pure. (H) */

/** The last answer for each product stands; the first list is the evening's. */
export function mergeCounts(day: ClosingDay, event: TillEvent): ClosingDay {
  if (event.kind !== "counts" || event.payload.context !== "closing") return day;
  const counted = new Map(day.counted.map((c) => [c.product_id, c]));
  for (const { product_id, grams = null, units = null, quarters = null, counted_at } of event.payload.items) {
    const before = counted.get(product_id);
    const since = before === undefined ? 1 : Date.parse(counted_at) - Date.parse(before.counted_at);
    // The same count again, once the server has it: its row stays as it is.
    const same = since === 0 && before?.grams === grams && before.units === units;
    if (since >= 0 && !same) counted.set(product_id, { product_id, grams, units, quarters, counted_at });
  }
  const count_list = day.count_list ?? event.payload.list ?? null;
  return {
    ...day,
    count_list,
    to_count: count_list?.length ?? day.to_count,
    counted: [...counted.values()].sort((a, b) => Date.parse(a.counted_at) - Date.parse(b.counted_at)),
  };
}

/** "5 de 8". A past evening that never began it has no list: nobody counted. */
export function countsProgress({ to_count, count_list, counted }: ClosingDay): StepProgress {
  if (to_count === 0) return { status: "done", figure: "nada que contar" };
  const done = count_list === null ? counted.length : counted.filter((c) => count_list.includes(c.product_id)).length;
  if (to_count === null || done === 0) return { status: "todo", figure: null };
  return { status: done >= to_count ? "done" : "partial", figure: `${Math.min(done, to_count)} de ${to_count}` };
}
