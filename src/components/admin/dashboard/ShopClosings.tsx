import { ChevronRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/cn";
import type { ClosingLines } from "@/lib/day-close/closing-lines";

const ROW = "flex min-h-16 items-center gap-3 px-4 py-2";

/** Which shops have closed, one line each, with the way to the shop's evening. */
export function ShopClosings({ closings }: { closings: ClosingLines }) {
  return (
    <section aria-labelledby="closings-heading" className="max-w-[62rem]">
      <h2 id="closings-heading" className="mb-3 text-xl font-bold">
        {closings.title}
      </h2>
      <ul className="num divide-y divide-line rounded-card border border-line bg-surface">
        {closings.lines.map((line) => {
          const words = (
            <>
              {line.warn && <TriangleAlert className="size-5 shrink-0 text-warn-ink" aria-hidden />}
              <span className={cn("min-w-0 flex-1", line.warn && "text-warn-ink")}>{line.text}</span>
            </>
          );
          return (
            <li key={line.shopId}>
              {line.href === null ? (
                <div className={ROW}>{words}</div>
              ) : (
                <Link href={line.href} className={cn(ROW, "active:bg-canvas")}>
                  {words}
                  <ChevronRight className="size-6 shrink-0 text-ink-muted" aria-hidden />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
