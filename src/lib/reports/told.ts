import { z } from "zod";
import { addDays } from "@/lib/time";

/**
 * What the messages have said of each shop's evening, kept with the message in cron_runs.details.told. By content and
 * not by time: a closing that waited for a lock starts before the message reads the day and is there only after it.
 * Pure.
 */

const ToldShopSchema = z.object({
  /** It had not closed yet. */
  open: z.boolean(),
  /** Cents; null = not known. */
  money: z.number().int().nullable(),
  /** null: the drawer is not counted there. */
  cash: z.object({ status: z.enum(["none", "ok", "short", "over", "unknown", "no_bizum"]), difference: z.number().int().nullable() }).nullable(),
  /** A shortage that was worked out and is not shown any more, in cents; left out: none (decision 98). */
  hid: z.number().int().optional(),
  /** By how much what was typed makes the drawer come out better than what is known, in cents; left out: they agree. */
  typed: z.number().int().optional(),
  /** Grams. */
  waste: z.number().int(),
  /** Goods by unit thrown away; left out: none. */
  wasteUnits: z.number().int().optional(),
  /** Counted, of how many. */
  counts: z.tuple([z.number().int(), z.number().int()]).nullable(),
});
export type ToldShop = z.infer<typeof ToldShopSchema>;
export const ToldSchema = z.record(z.string(), ToldShopSchema);
/** By shop id. */
export type Told = z.infer<typeof ToldSchema>;

const DetailsSchema = z.object({ told: ToldSchema }).partial();
const MorningDetailsSchema = z.object({ told: z.record(z.string(), ToldSchema) }).partial();

export interface RunRow {
  job_name: string;
  run_date: string;
  status: string;
  details: unknown;
}

export const NIGHT_JOB = "nightly-report";
export const MORNING_JOB = "morning-forecast";
export const lateJob = (shopId: number): `late-closing:${number}` => `late-closing:${shopId}`;

export function toldIn(details: unknown): Told | null {
  const parsed = DetailsSchema.safeParse(details);
  return parsed.success ? (parsed.data.told ?? null) : null;
}

/** How many mornings look back. */
export const LOOK_BACK_DAYS = 7;

/** The part of a shop's evening the owner is told again when it changes. */
export function changes(before: ToldShop | undefined, now: ToldShop): { open: boolean; money: boolean; cash: boolean; waste: boolean; hid: boolean; typed: boolean } {
  return {
    open: before?.open !== now.open,
    money: before?.money !== now.money,
    cash: before === undefined ? now.cash !== null : now.cash !== null && (before.cash?.status !== now.cash.status || before.cash.difference !== now.cash.difference),
    waste: (before?.waste ?? 0) !== now.waste || (before?.wasteUnits ?? 0) !== (now.wasteUnits ?? 0),
    hid: now.hid !== undefined && before?.hid !== now.hid,
    typed: now.typed !== undefined && before?.typed !== now.typed,
  };
}

/**
 * The days the morning of `today` has to look at, each with what was last said of it. Yesterday also when its message
 * was tried and could not be sent: then nothing was said. A night nobody tried to tell, or a day before the messages kept what they said is over for good.
 */
export function daysToTell(rows: readonly RunRow[], today: string): Array<{ day: string; told: Told }> {
  const ok = rows.filter((r) => r.status === "ok");
  return Array.from({ length: LOOK_BACK_DAYS }, (_, i) => addDays(today, -1 - i)).flatMap((day) => {
    const night = ok.find((r) => r.job_name === NIGHT_JOB && r.run_date === day);
    const mornings = ok
      .filter((r) => r.job_name === MORNING_JOB && r.run_date > day && r.run_date < today)
      .sort((a, b) => a.run_date.localeCompare(b.run_date))
      .flatMap((r) => {
        const parsed = MorningDetailsSchema.safeParse(r.details);
        return parsed.success && parsed.data.told?.[day] ? [parsed.data.told[day]] : [];
      });
    const atNight = night ? toldIn(night.details) : null;
    // The released message, or another version's: what it said cannot be compared.
    if (night && atNight === null) return [];
    const failed = day === addDays(today, -1) && rows.some((r) => r.job_name === NIGHT_JOB && r.run_date === day);
    if (!night && mornings.length === 0 && !failed) return [];
    const late = ok.filter((r) => r.job_name.startsWith("late-closing:") && r.run_date === day).map((r) => toldIn(r.details) ?? {});
    return [{ day, told: Object.assign({}, atNight, ...late, ...mornings) as Told }];
  });
}

