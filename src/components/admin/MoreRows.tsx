import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

/** The rows past the tenth of a list to look at, one tap away: "Ver los otros 12". */
export function MoreRows({ count, children }: { count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <details className="group border-t border-line">
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-2 rounded-card px-4 font-semibold select-none focus-visible:-outline-offset-4 active:bg-canvas [&::-webkit-details-marker]:hidden">
        {count === 1 ? "Ver el otro" : `Ver los otros ${count}`}
        <ChevronDown className="size-6 shrink-0 text-ink-muted group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-line">{children}</div>
    </details>
  );
}
