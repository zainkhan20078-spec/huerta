import { z } from "zod";
import type { PurchaseOrder } from "@/lib/buying";
import { log } from "@/lib/log";
import type { OrderLine } from "./order";
import type { OrderRequest } from "./order-api";

/**
 * The changes to an order that the server has not confirmed yet, kept on the device per market
 * day: they survive no signal, an ended session and a closed tab, and are sent until they arrive.
 * One entry per product, the last figure written.
 */

const Line = z.object({ crates: z.number().int().nullable(), calculated: z.number().int().nullable(), written_at: z.string() });
const QueueSchema = z.object({
  lines: z.record(z.string(), Line),
  budget: z.object({ value: z.number().nullable(), written_at: z.string() }).optional(),
  /** Per product, the time of the last figure sent: a later one carries a later time, also if the clock has been put right since. */
  floor: z.record(z.string(), z.string()).optional(),
});
export type Queue = z.infer<typeof QueueSchema>;

export const EMPTY: Queue = { lines: {} };

export const pendingCount = (queue: Queue) => Object.keys(queue.lines).length + (queue.budget ? 1 : 0);

/** Never before `floor`, and always after what it replaces: two taps in one millisecond stay two. */
function later(now: string, previous: string | undefined, floor: string | undefined): string {
  let at = Date.parse(now);
  if (previous !== undefined) at = Math.max(at, Date.parse(previous) + 1);
  if (floor !== undefined) at = Math.max(at, Date.parse(floor) + 1);
  return new Date(at).toISOString();
}

export function addLines(queue: Queue, lines: readonly OrderLine[]): Queue {
  const next = { ...queue.lines };
  for (const l of lines) {
    next[l.product_id] = { crates: l.crates, calculated: l.calculated, written_at: later(l.written_at, next[l.product_id]?.written_at, queue.floor?.[l.product_id]) };
  }
  return { ...queue, lines: next };
}

export function addBudget(queue: Queue, value: number | null, now: string): Queue {
  return { ...queue, budget: { value, written_at: later(now, queue.budget?.written_at, undefined) } };
}

export function requestOf(queue: Queue, day: string): OrderRequest {
  const lines = Object.entries(queue.lines).map(([product_id, l]) => ({ product_id, ...l }));
  return {
    day,
    ...(queue.budget ? { budget: queue.budget.value, budget_at: queue.budget.written_at } : {}),
    ...(lines.length > 0 ? { lines } : {}),
  };
}

/** After a request, answered or not: what arrived leaves the queue, unless it has been written again since. */
export function settled(queue: Queue, sent: OrderRequest, answered: boolean): Queue {
  const lines = { ...queue.lines };
  const floor = { ...queue.floor };
  for (const s of sent.lines ?? []) {
    floor[s.product_id] = s.written_at;
    if (answered && lines[s.product_id]?.written_at === s.written_at) delete lines[s.product_id];
  }
  const budget = answered && queue.budget && queue.budget.written_at === sent.budget_at ? undefined : queue.budget;
  return { lines, floor, ...(budget ? { budget } : {}) };
}

/** The order as it will be once everything waiting has arrived: what he wrote shows at once. */
export function overlay(order: PurchaseOrder, queue: Queue): PurchaseOrder {
  if (pendingCount(queue) === 0) return order;
  const lines = new Map(order.lines.map((l) => [l.product_id, l]));
  for (const [product_id, l] of Object.entries(queue.lines)) {
    if (l.crates === null) lines.delete(product_id);
    else lines.set(product_id, { product_id, crates: l.crates, calculated: l.calculated, written_at: l.written_at });
  }
  return { ...order, lines: [...lines.values()], ...(queue.budget ? { budget: queue.budget.value, budget_set: true } : {}) };
}

// ---------------------------------------------------------------------------
// On the device
// ---------------------------------------------------------------------------

export const QUEUE_PREFIX = "huerta.pedido.";
const PREFIX = QUEUE_PREFIX;

export function readQueue(storage: Storage, day: string): Queue {
  try {
    const raw = storage.getItem(PREFIX + day);
    return raw === null ? EMPTY : (QueueSchema.safeParse(JSON.parse(raw)).data ?? EMPTY);
  } catch (err) {
    log.warn("purchase.queue_unreadable", { day }, err);
    return EMPTY;
  }
}

/** false = the device could not keep it (full, or storage off): the change then lives only on the open page. */
export function writeQueue(storage: Storage, day: string, queue: Queue): boolean {
  try {
    if (pendingCount(queue) === 0) storage.removeItem(PREFIX + day);
    else storage.setItem(PREFIX + day, JSON.stringify(queue));
    return true;
  } catch (err) {
    log.warn("purchase.queue_not_kept", { day }, err);
    return false;
  }
}

/** The market days with something waiting. */
export function queuedDays(storage: Storage): string[] {
  try {
    return Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "")
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => key.slice(PREFIX.length))
      .filter((day) => pendingCount(readQueue(storage, day)) > 0)
      .sort();
  } catch (err) {
    log.warn("purchase.queue_unreadable", {}, err);
    return [];
  }
}
