import { CLOCK_TOLERANCE_MS, CLOCK_WARNING_MS, clockOffsetMs } from "@/lib/closing/clock";
import { madridToday } from "@/lib/time";
import type { ClockChange } from "./clock-moved";

/**
 * What time it is in the shop, on a tablet whose clock may be hours off. Every poll says the server's
 * time, and the difference is applied by the server's own rule: up to 2 minutes it is only the network.
 *
 * Entries keep the tablet's clock as it is (occurred_at, sent_at): the server puts them right. This clock
 * decides which business day an entry belongs to and what the till shows.
 */
export class TillClock {
  /** The server's clock less the tablet's, in ms, as last heard. */
  private behindBy = 0;
  private seen: { device: number; steady: number } | null = null;
  /** Somebody has put the clock right (or wrong) while this page is open. */
  onMoved: ((change: ClockChange) => void) | null = null;

  /** `device`: the tablet's clock. `steady`: one that nobody can change; left out, a change is only seen at the next poll. */
  constructor(
    private readonly device: () => number = Date.now,
    private readonly steady?: () => number,
  ) {}

  /**
   * Has the clock been moved since the last look? Back: surely. Forward it also jumps after a sleep, in which the steady
   * one may stand still: so only a jump that puts a wrong clock right counts. Anything else waits for the next poll.
   */
  look(): void {
    if (!this.steady) return;
    const now = { device: this.device(), steady: this.steady() };
    const before = this.seen;
    this.seen = now;
    if (before === null) return;
    const moved = now.device - before.device - (now.steady - before.steady);
    const putRight = Math.abs(this.behindBy) > CLOCK_WARNING_MS && Math.abs(this.behindBy - moved) < CLOCK_WARNING_MS;
    if (!putRight && moved > -CLOCK_TOLERANCE_MS) return;
    const by = putRight ? this.behindBy : moved;
    this.behindBy -= by;
    this.onMoved?.({ by, from: now.device - moved });
  }

  /** Call it when an answer arrives that says the server's time. */
  observe(serverTime: string | undefined): void {
    this.look();
    const difference = serverTime === undefined ? Number.NaN : Date.parse(serverTime) - this.device();
    if (Number.isFinite(difference)) this.behindBy = difference;
  }

  /** How far the tablet is behind (positive) or ahead (negative), in ms; 0 within the tolerance. */
  wrongBy(): number {
    this.look();
    return clockOffsetMs(new Date(0).toISOString(), new Date(this.behindBy));
  }

  /**
   * The server's time as this tablet knows it, less two seconds for what is just being stored: never ahead of it. For
   * "everything made before this has been sent", where the two minutes of wrongBy() are too coarse.
   */
  asOf(): string {
    this.look();
    return new Date(this.device() + this.behindBy - 2_000).toISOString();
  }

  /** The time in the shop. */
  now(): Date {
    return new Date(this.device() + this.wrongBy());
  }

  /** The shop's day at `at`, a time of the tablet's own clock; now if left out. */
  day(at: Date = new Date(this.device())): string {
    const corrected = madridToday(new Date(at.getTime() + this.wrongBy()));
    // Close to the tolerance the server may or may not shift the entry, and just past midnight its day and
    // ours can differ. The earlier one is right for both: the day before is still open, tomorrow is refused.
    if (Math.abs(this.behindBy) > 2 * CLOCK_TOLERANCE_MS) return corrected;
    const [own, server] = [madridToday(at), madridToday(new Date(at.getTime() + this.behindBy))];
    return own < server ? own : server;
  }
}

let browserClock: TillClock | null = null;

/** One per tab, for both queues and the till. */
export function getBrowserClock(): TillClock {
  return (browserClock ??= new TillClock(Date.now, () => performance.now()));
}
