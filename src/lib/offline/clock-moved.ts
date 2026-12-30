import { z } from "zod";
import { CLOCK_WARNING_MS } from "@/lib/closing/clock";
import { log } from "@/lib/log";
import { TILL_COPY_MS } from "@/lib/offline-pages/mark";

/**
 * Somebody put the tablet's clock right while sales and entries were waiting on it. The server puts the times of what it is
 * sent right by what the clock reads at the moment of sending: that would leave what was timed before the change hours or
 * days wrong. So their ids are kept here with how far the clock was moved, and each goes with the time that the old clock
 * would read now. The queues' own records stay as they are: an older version of the app has to be able to read them.
 */

export interface ClockChange {
  /** How far the clock was moved, in ms: forward is positive. */
  by: number;
  /** A time of the old clock, from before the change. */
  from: number;
}

export const CLOCK_MOVED_KEY = "huerta.clock-moved";
const KEPT_IDS = 1_000;

const ChangeSchema = z.object({ by: z.number(), from: z.number() });
const MovedSchema = z.object({ sales: ChangeSchema.optional(), entries: ChangeSchema.optional(), ids: z.array(z.tuple([z.string(), z.number()])) });
type Moved = z.infer<typeof MovedSchema>;
type Queue = "sales" | "entries";

let known: { raw: string | null; moved: Moved; ids: ReadonlyMap<string, number> } = { raw: null, moved: { ids: [] }, ids: new Map() };

function read(): typeof known {
  if (typeof window === "undefined") return known;
  try {
    const raw = window.localStorage.getItem(CLOCK_MOVED_KEY);
    if (raw !== known.raw) {
      const moved = raw === null ? { ids: [] } : (MovedSchema.safeParse(JSON.parse(raw)).data ?? { ids: [] });
      known = { raw, moved, ids: new Map(moved.ids) };
    }
  } catch (err) {
    log.warn("clock_moved.unreadable", {}, err);
  }
  return known;
}

/** How far the clock has been moved since the sale or entry `id` was timed; 0 for nearly all. */
export const movedSince = (id: string): number => read().ids.get(id) ?? 0;

/** `at`, a time of the clock as it was, as the clock of now would have read it. */
export function onClockOfNow(id: string, at: string): string {
  const by = movedSince(id);
  return by === 0 ? at : new Date(Date.parse(at) + by).toISOString();
}

/** What the clock with which `id` was timed would read now. */
export const sentAt = (id: string, now: number): string => new Date(now - movedSince(id)).toISOString();

/**
 * One change is told several times: by each tab that is open, when it next looks, and by each opening of a copy from before
 * it. The same step again within that time is the same change.
 */
function isKnown(before: ClockChange | undefined, { by, from }: ClockChange): boolean {
  return before !== undefined && Math.abs(before.by - by) < CLOCK_WARNING_MS && from - before.from < TILL_COPY_MS;
}

/** `ids`: everything that queue has timed and may still be asked about. Never throws. */
export function noteClockMoved(queue: Queue, change: ClockChange, ids: readonly string[]): void {
  const { moved, ids: before } = read();
  if (isKnown(moved[queue], change)) return;
  const added = [...new Set(ids)].map((id): [string, number] => [id, (before.get(id) ?? 0) + change.by]);
  const others = moved.ids.filter(([id]) => !added.some(([a]) => a === id));
  try {
    window.localStorage.setItem(CLOCK_MOVED_KEY, JSON.stringify({ ...moved, [queue]: change, ids: [...others, ...added].slice(-KEPT_IDS) } satisfies Moved));
    log.info("clock_moved.noted", { queue, by: change.by, waiting: added.length });
  } catch (err) {
    log.warn("clock_moved.not_noted", { queue, by: change.by }, err);
  }
}
