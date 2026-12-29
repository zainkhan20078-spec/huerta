import type { TillEvent } from "./events";
import type { ClosingDay, ClosingInfo } from "./types";

/** The waste of a day as the tablet knows it: what the last poll had, and its own entries. Client-safe. */

export type WasteNote = Pick<ClosingDay["waste"][number], "event_id" | "product_id" | "grams" | "units" | "at" | "entry">;

export type WasteLine = Pick<WasteNote, "product_id" | "grams" | "units" | "at"> & {
  id: string;
  /** Saved on this tablet, not on the server yet. */
  waiting: boolean;
};

/** For a list a person reads: newest first, without what was taken back. */
export function wasteLines(
  waste: readonly (WasteNote & { voided_at?: string | null })[],
  own: readonly { id: string; state: string }[],
): WasteLine[] {
  const waiting = new Set(own.filter((e) => e.state === "held" || e.state === "pending").map((e) => e.id));
  return waste
    .filter((n) => !n.voided_at)
    .map(({ event_id: id, product_id, grams, units, at }) => ({ id, product_id, grams, units, at, waiting: waiting.has(id) }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/**
 * Oldest first, each entry once: the poll and the outbox share its id. Taken back ones are left out.
 * `known` is false while the server has not said that day: then it is this tablet's part only.
 */
export function wasteOfDay(closing: ClosingInfo | null, own: readonly { event: TillEvent }[], day: string): { notes: WasteNote[]; known: boolean } {
  const polled = closing?.days.find((d) => d.day === day);
  const notes = new Map<string, WasteNote>();
  const voided = new Set<string>();
  for (const note of polled?.waste ?? []) {
    if (note.voided_at === null) notes.set(note.event_id, note);
    else voided.add(note.event_id);
  }
  for (const { event } of own) {
    if (event.kind !== "waste" || event.day !== day || notes.has(event.event_id) || voided.has(event.event_id)) continue;
    const { product_id, grams = null, units = null, entry } = event.payload;
    notes.set(event.event_id, { event_id: event.event_id, product_id, grams, units, at: event.occurred_at, entry });
  }
  return { notes: [...notes.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), known: polled !== undefined };
}
