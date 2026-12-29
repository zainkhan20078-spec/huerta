/**
 * A tablet times everything it queues with its own clock, which can be hours off. At every
 * attempt it also says what its clock reads right then (`sent_at`), so the server can put the
 * times right. submit_till_event() applies the same rule to queued entries.
 */

/** Up to this difference is mostly the network: left alone. */
export const CLOCK_TOLERANCE_MS = 2 * 60_000;

/** From this difference on the till tells the person that the tablet's clock is wrong. */
export const CLOCK_WARNING_MS = 5 * 60_000;

/** How far the device is behind (positive) or ahead (negative); 0 within the tolerance or when it did not say. */
export function clockOffsetMs(sentAt: string | undefined, now: Date = new Date()): number {
  if (sentAt === undefined) return 0;
  const offset = now.getTime() - Date.parse(sentAt);
  return Number.isFinite(offset) && Math.abs(offset) > CLOCK_TOLERANCE_MS ? offset : 0;
}

/** `at` as our clock would have read it. Unchanged when the device's clock is right. */
export function correctedTime(at: string, sentAt: string | undefined, now: Date = new Date()): string {
  const offset = clockOffsetMs(sentAt, now);
  return offset === 0 ? at : new Date(Date.parse(at) + offset).toISOString();
}
