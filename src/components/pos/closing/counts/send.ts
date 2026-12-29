import { CountDraftSchema, countPayload, productsWord, withoutSent } from "@/lib/closing/count-draft";
import { addDays } from "@/lib/time";
import { draftKey, type DraftStore } from "@/lib/offline/drafts";
import type { Outbox } from "@/lib/offline/outbox";

/** A count still being tapped is left alone this long; then it goes by itself. */
export const SEND_AFTER_MS = 2 * 60_000;
/** As long as a draft is kept. */
const DAYS = 7;

export const COUNTS_LABEL = "Qué queda";

/**
 * Counts that stayed on the tablet because it went dark for good before they were sent: at the next start they go,
 * with the hour of their taps, so that a newer count stands. `day`: the closing day now.
 */
export async function sendLeftCounts(shopId: number, day: string, outbox: Pick<Outbox, "submit">, drafts: Pick<DraftStore, "get" | "set" | "clear">, now: number): Promise<void> {
  for (let back = 0; back < DAYS; back += 1) {
    const of = addDays(day, -back);
    const key = draftKey(shopId, of, "counts");
    const read = () => CountDraftSchema.safeParse(drafts.get(key));
    const parsed = read();
    if (!parsed.success) continue;
    const draft = parsed.data;
    const payload = countPayload(draft, draft.list);
    if (payload === null || draft.answers.some((a) => now - Date.parse(a.at) < SEND_AFTER_MS)) continue;
    try {
      await outbox.submit({ kind: "counts", payload, day: of, label: { title: COUNTS_LABEL, detail: productsWord(payload.items.length) } });
    } catch {
      // It could not be stored: the draft stays as it is.
      continue;
    }
    const after = read();
    if (!after.success) continue;
    const rest = withoutSent(after.data, draft.answers);
    if (rest.answers.length === 0) drafts.clear(key);
    else drafts.set(key, rest);
  }
}
