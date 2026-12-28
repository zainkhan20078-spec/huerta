import { CircleCheck, TriangleAlert } from "lucide-react";
import { keepTogether } from "@/lib/admin/figures";
import type { DayCloseView } from "@/lib/day-close/types";
import { dayVerdict, isQuietClosedDay, reviewSentence } from "@/lib/day-close/words";

export const REVIEW_ID = "por-revisar";

/** Does the day add up, in one sentence, and how much is left to look at. */
export function VerdictLine({ view, asOf }: { view: DayCloseView; asOf: string }) {
  const { tone, text } = dayVerdict(view, asOf);
  // A closed day shows no list.
  const count = isQuietClosedDay(view) ? 0 : view.review.length;
  return (
    <p className="num flex gap-2 text-pretty lg:text-lg lg:leading-7 lg:[&>svg]:mt-0.5">
      {tone === "ok" && <CircleCheck className="size-6 shrink-0 text-primary" aria-hidden />}
      {tone === "warn" && <TriangleAlert className="size-6 shrink-0 text-warn" aria-hidden />}
      <span>
        {keepTogether(text)}{" "}
        {count > 0 && (
          // The words, and room for a finger around them.
          <a href={`#${REVIEW_ID}`} className="relative font-semibold whitespace-nowrap underline underline-offset-3 after:absolute after:-inset-x-2 after:-top-4 after:-bottom-5">
            {reviewSentence(count)}
          </a>
        )}
      </span>
    </p>
  );
}
