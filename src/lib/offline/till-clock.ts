import { CLOCK_TOLERANCE_MS, CLOCK_WARNING_MS, clockOffsetMs } from "@/lib/closing/clock";
import { madridToday } from "@/lib/time";

/** What both clocks read at one moment. */
export interface ClockMark {
  device: number;
  steady: number;
}

/**
 * What time it is in the shop, on a tablet whose clock may be hours off. Every poll says the server's
 * time, and the difference is applied by the server's own rule: up to 2 minutes it is only the network.
 *
 * What is noted keeps the tablet's clock as it is. While the clock's error is certain it is stored beside it
 * (errorAt), and that time stands for good. Otherwise the server puts it right by what the clock reads at the moment of
 * sending (sent_at), as it always did. This clock also decides which business day an entry belongs to and what the till shows.
 *
 * Certain is only what a poll has said, for as long as the clock then goes on without a jump. A jump back is somebody
 * setting it: the error follows it at once. A jump forward may as well be the tablet waking up, whose steady clock stood
 * still: it says nothing, but that a step back before it may have been undone. After either one nothing is certain until
 * the next poll, for how far it was moved cannot be told from how long it slept.
 */
export class TillClock {
  /** The server's clock less the tablet's, in ms, as last heard, and followed since where somebody set the clock back. */
  private behindBy = 0;
  /** As last heard. */
  private heard = 0;
  /** There has been a jump forward since: a sleep, or a clock set wrong. */
  private leapt = false;
  /** Since when, by the tablet's clock, `behindBy` has been certain; null = it is not. */
  private since: number | null = null;
  /** The tablet's clock less the steady one: the same for as long as nobody sets it and it does not sleep. */
  private apart: number | null = null;
  /** What the till shows by it has moved. */
  onChange: (() => void) | null = null;

  /** `device`: the tablet's clock. `steady`: one that nobody can set; without it nothing is ever certain. */
  constructor(
    private readonly device: () => number = Date.now,
    private readonly steady?: () => number,
  ) {}

  mark(): ClockMark {
    return { device: this.device(), steady: this.steady?.() ?? 0 };
  }

  private change(behindBy: number): void {
    const before = this.wrongNow();
    this.behindBy = behindBy;
    if (Math.abs(this.wrongNow() - before) > CLOCK_TOLERANCE_MS) this.onChange?.();
  }

  /** Often, so that a step and a sleep after it are two. */
  look(): void {
    if (!this.steady) return;
    const { device, steady } = this.mark();
    const apart = device - steady;
    this.apart ??= apart;
    const jump = apart - this.apart;
    if (Math.abs(jump) <= CLOCK_TOLERANCE_MS) return;
    this.apart = apart;
    this.since = null;
    const near = (a: number, b: number) => Math.abs(a - b) < CLOCK_WARNING_MS;
    const followed = this.behindBy - jump;
    // In doubt it is what was last heard. A step back is followed where nothing before it was left unexplained, or where it
    // puts the clock right; and what it put right stays so, unless the jump forward undoes it.
    if (jump < 0) this.change(!this.leapt || near(followed, 0) ? followed : this.heard);
    else if (!near(this.behindBy, 0) || near(followed, this.heard)) this.change(this.heard);
    this.leapt ||= jump > 0;
  }

  /** An answer to a poll that was asked for at `asked` says the server's time. */
  observe(serverTime: string | undefined, asked?: ClockMark): void {
    this.look();
    const now = this.mark();
    const difference = serverTime === undefined ? Number.NaN : Date.parse(serverTime) - now.device;
    if (!Number.isFinite(difference)) return;
    // An answer that was long on its way, or lay there while the tablet slept, is so much older at most.
    const late = this.steady && asked ? Math.max(Math.abs(now.device - asked.device), now.steady - asked.steady) : 0;
    this.heard = late <= CLOCK_TOLERANCE_MS ? difference : Math.min(Math.max(this.behindBy, difference), difference + late);
    this.leapt = false;
    this.change(this.heard);
    if (!this.steady) return;
    this.apart = now.device - now.steady;
    this.since = asked !== undefined && late <= CLOCK_TOLERANCE_MS ? (this.since ?? now.device) : null;
  }

  /** The time by which a page was drawn, or what a person said it is: good until a poll knows better. */
  assume(time: string | undefined): void {
    this.look();
    const difference = time === undefined ? Number.NaN : Date.parse(time) - this.device();
    if (this.since !== null || !Number.isFinite(difference)) return;
    this.heard = difference;
    this.leapt = true; // Nobody knows what was done to the clock before the page was opened.
    this.change(difference);
  }

  /** The clock's error at `times`, all of its own reading, if that is certain; to be stored with what was noted then. */
  errorAt(times: readonly number[]): number | undefined {
    this.look();
    const since = this.since;
    return since === null || times.some((at) => at < since) ? undefined : this.wrongNow();
  }

  /** The server's time, if it is certain. */
  certainNow(): Date | undefined {
    this.look();
    return this.since === null ? undefined : new Date(this.device() + this.wrongNow());
  }

  private wrongNow(): number {
    return clockOffsetMs(new Date(0).toISOString(), new Date(this.behindBy));
  }

  /** How far the tablet is behind (positive) or ahead (negative), in ms; 0 within the tolerance. */
  wrongBy(): number {
    this.look();
    return this.wrongNow();
  }

  /**
   * How far the times of something noted with that error have to be moved to be of the clock as it is now: everything that
   * reads them adds wrongBy(). 0 for what has no error stored.
   */
  toNow(error: number | undefined): number {
    const by = error === undefined ? 0 : error - this.wrongBy();
    return Math.abs(by) > CLOCK_TOLERANCE_MS ? by : 0;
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
    const wrongBy = this.wrongBy();
    return new Date(this.device() + wrongBy);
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
