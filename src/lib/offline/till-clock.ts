import { CLOCK_TOLERANCE_MS, clockOffsetMs } from "@/lib/closing/clock";
import { madridToday } from "@/lib/time";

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

  /** `device`: the tablet's clock. */
  constructor(private readonly device: () => number = Date.now) {}

  /** Call it when an answer arrives that says the server's time. */
  observe(serverTime: string | undefined): void {
    const difference = serverTime === undefined ? Number.NaN : Date.parse(serverTime) - this.device();
    if (Number.isFinite(difference)) this.behindBy = difference;
  }

  /** How far the tablet is behind (positive) or ahead (negative), in ms; 0 within the tolerance. */
  wrongBy(): number {
    return clockOffsetMs(new Date(0).toISOString(), new Date(this.behindBy));
  }

  /**
   * The server's time as this tablet knows it, less two seconds for what is just being stored: never ahead of it. For
   * "everything made before this has been sent", where the two minutes of wrongBy() are too coarse.
   */
  asOf(): string {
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
