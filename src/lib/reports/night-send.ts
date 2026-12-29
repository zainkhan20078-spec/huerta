import type { OwnerMessage, OwnerSendResult } from "@/lib/bot";
import { log } from "@/lib/log";
import type { Json } from "@/lib/supabase/database.types";
import { madridParts, madridToday } from "@/lib/time";
import { toldOf, type Night } from "./night";
import { lateClosingText } from "./night-format";
import { lateJob, NIGHT_JOB, toldIn, type Told } from "./told";

/**
 * One message a night. It goes when the last shop has closed, at the earliest at 21:30 and at the latest at 22:30;
 * at 21:30 where no shop closes with the tablet. Two callers: the clock (21:30 and 22:30), and every closing that
 * arrives. A shop that closes after it gets one short message; after midnight the 04:30 message tells the rest.
 *
 * Told exactly once, in whatever order they come: a closing is stored first and looks at the message's row then;
 * the message marks its row first and looks at the shops then. One of the two sees the other, and the claim of
 * cron_runs keeps it to one.
 */

const FROM = 21 * 60 + 30;
const AT_THE_LATEST = 22 * 60 + 30;

export interface NightStore {
  /** true = this caller owns it. A run that failed can be claimed again, one that was killed after 30 minutes. */
  tryStart(job: string, date: string): Promise<boolean>;
  finish(job: string, date: string, status: "ok" | "error", details: Json): Promise<void>;
  read(job: string, date: string): Promise<{ status: string; details: unknown } | null>;
}

export interface NightDeps {
  now: () => Date;
  store: NightStore;
  /** The evening as it is now. */
  night: (date: string) => Promise<Night>;
  /** The whole message about an evening just read. */
  compose: (night: Night) => Promise<{ message: OwnerMessage; summary: { [key: string]: Json | undefined }; payload: Record<string, unknown> }>;
  send: (message: OwnerMessage) => Promise<OwnerSendResult>;
  /** The switches, a channel, and not the public demo. */
  allowed: () => Promise<boolean>;
}

export type NightOutcome =
  | { sent: false; skipped: "OUTSIDE_WINDOW" | "NOT_WANTED" | "WAITING" | "ALREADY_RAN" }
  | { sent: boolean; delivery: OwnerSendResult; message: OwnerMessage; payload: Record<string, unknown> };

const minuteOf = (now: Date) => {
  const { hour, minute } = madridParts(now);
  return hour * 60 + minute;
};

/** `by`: the clock, or the shop whose closing has just been stored. */
export async function nightSend(date: string, by: "clock" | number, deps: NightDeps): Promise<NightOutcome> {
  const now = deps.now();
  if (madridToday(now) !== date || minuteOf(now) < FROM) return { sent: false, skipped: "OUTSIDE_WINDOW" };
  if (!(await deps.allowed())) return { sent: false, skipped: "NOT_WANTED" };

  const before = await deps.night(date);
  if (!before.closes && by !== "clock") return { sent: false, skipped: "NOT_WANTED" };
  if (before.closes && before.shops.some((s) => s.open) && minuteOf(now) < AT_THE_LATEST) return { sent: false, skipped: "WAITING" };

  if (await deps.store.tryStart(NIGHT_JOB, date)) {
    const outcome = await sendNight(date, deps);
    if (outcome.told !== null) await tellLate(date, outcome.told, await deps.night(date), deps);
    return outcome.result;
  }
  // Somebody else has it. Still running: whoever sends it looks at the shops once it has marked it.
  const row = await deps.store.read(NIGHT_JOB, date);
  const told = row?.status === "ok" ? toldIn(row.details) : null;
  // Read after the row: what is in neither is told by nobody else.
  if (told !== null) await tellLate(date, told, await deps.night(date), deps);
  return { sent: false, skipped: "ALREADY_RAN" };
}

async function sendNight(date: string, deps: NightDeps): Promise<{ result: NightOutcome; told: Told | null }> {
  let night: Night;
  let made: Awaited<ReturnType<NightDeps["compose"]>>;
  const read_at = deps.now().toISOString();
  try {
    // Again, and after the claim: this is what the message says.
    night = await deps.night(date);
    made = await deps.compose(night);
  } catch (err) {
    await mark(deps, NIGHT_JOB, date, "error", { stage: "compute", message: String(err instanceof Error ? err.message : err).slice(0, 500) });
    throw err;
  }
  const told = night.closes ? toldOf(night) : null;
  const delivery = await deps.send(made.message);
  const marked = await mark(deps, NIGHT_JOB, date, delivery.delivered ? "ok" : "error", {
    ...made.summary,
    sent: delivery.delivered,
    channel: delivery.channel,
    read_at,
    // Which closings it held, and what it said of each shop.
    ...(told === null ? {} : { told, held: night.shops.filter((s) => s.closedAt !== null).map((s) => s.id) }),
    ...(delivery.error ? { error: delivery.error } : {}),
  });
  return { result: { sent: delivery.delivered, delivery, message: made.message, payload: made.payload }, told: delivery.delivered && marked ? told : null };
}

/** The shops the message had as open and that have closed: one short message each, whoever gets here first. */
async function tellLate(date: string, told: Told, night: Night, deps: NightDeps): Promise<void> {
  for (const shop of night.shops) {
    // The owner knows what he has closed himself.
    if (!told[String(shop.id)]?.open || shop.open || shop.closedAt === null || shop.byOwner) continue;
    const job = lateJob(shop.id);
    if (!(await deps.store.tryStart(job, date))) continue;
    const delivery = await deps.send({ text: (style, locale) => lateClosingText(night, shop.id, { style, locale }) });
    await mark(deps, job, date, delivery.delivered ? "ok" : "error", { sent: delivery.delivered, channel: delivery.channel, told: { [String(shop.id)]: shop.told }, ...(delivery.error ? { error: delivery.error } : {}) });
  }
}

/** false: it was sent, and the row does not say so. After 30 minutes it can be claimed again. */
async function mark(deps: NightDeps, job: string, date: string, status: "ok" | "error", details: Json): Promise<boolean> {
  try {
    await deps.store.finish(job, date, status, details);
    return true;
  } catch (err) {
    log.error("night.finish_failed", { job, date }, err);
    return false;
  }
}
