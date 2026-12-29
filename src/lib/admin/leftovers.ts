import { CRATE_WORDS, formatCount } from "@/lib/money";
import { addDays, daysBetween, madridToday } from "@/lib/time";
import { remainingCrates } from "./drafts";
import type { ClearedLine, DraftLineDto, LeftoverReason } from "./types";

/**
 * Crates of published lines that were never unloaded. Those of a delivery published today are still
 * on their way out of the van; older ones are leftovers, folded into one line until he takes them off.
 */

/** What was taken off can come back for this many days. */
export const BRING_BACK_DAYS = 7;

export const LEFTOVER_REASON_WORDS: Record<LeftoverReason, string> = {
  not_arrived: "no llegó",
  entry_error: "error al apuntar",
  cleared: "quitadas todas juntas",
};

/** The Madrid day a line was published. */
function publishedDay(line: Pick<DraftLineDto, "published_at" | "created_at">): string {
  return madridToday(new Date(line.published_at ?? line.created_at));
}

export function splitLeftovers(open: readonly DraftLineDto[], today: string): { today: DraftLineDto[]; old: DraftLineDto[] } {
  const fresh = open.filter((l) => publishedDay(l) >= today);
  const old = open
    .filter((l) => publishedDay(l) < today)
    .sort((a, b) => (a.published_at ?? "").localeCompare(b.published_at ?? "") || a.product_name.localeCompare(b.product_name, "es"));
  return { today: fresh, old };
}

/** "3 productos, 4 cajas. La más antigua, de hace 9 días." */
export function leftoverSummary(old: readonly DraftLineDto[], today: string): string {
  const products = new Set(old.map((l) => l.product_id)).size;
  const crates = old.reduce((sum, l) => sum + remainingCrates(l), 0);
  const days = Math.max(1, ...old.map((l) => daysBetween(publishedDay(l), today)));
  const age = days === 1 ? "De ayer." : `${old.length === 1 ? "De" : "La más antigua, de"} hace ${days} días.`;
  return `${formatCount(products, { one: "producto", other: "productos" })}, ${formatCount(crates, CRATE_WORDS)}. ${age}`;
}

/** "Cebolla, 1 caja, no llegó" */
export function clearedWords(line: ClearedLine): string {
  return `${line.product_name}, ${formatCount(line.crates, CRATE_WORDS)}, ${LEFTOVER_REASON_WORDS[line.reason]}`;
}

/** Lines taken off before this instant cannot come back from the screen any more. */
export function bringBackSince(now: Date): string {
  return `${addDays(madridToday(now), -BRING_BACK_DAYS)}T00:00:00.000Z`;
}
