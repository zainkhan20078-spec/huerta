import type { ReactNode } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { cn } from "@/lib/cn";

/**
 * The top of an owner screen: the h1, the sentence under it, the public demo's line in English and its keys. From lg they share a
 * row. On phones the square keys (`keys`) stay beside the title, those with words (`wideKeys`) go
 * under the sentence, or where the screen puts them (`wideKeysClassName`), and `next`, the one
 * green key, is kept at the bottom of the screen.
 */
export function ScreenHead({
  title,
  titleId,
  lead,
  english,
  keys,
  wideKeys,
  wideKeysClassName,
  next,
  className,
}: {
  title: ReactNode;
  titleId?: string;
  lead?: ReactNode;
  /** What the screen is for (SCREENS_IN_ENGLISH): only the public demo shows it. */
  english?: string;
  keys?: ReactNode;
  wideKeys?: ReactNode;
  wideKeysClassName?: string;
  next?: ReactNode;
  className?: string;
}) {
  return (
    // The box that "big-text" is measured against: with very large text the keys drop under the title.
    <div className="lg:@container/page">
      <div className={cn("grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 lg:flex big-text:flex-wrap", className)}>
        <div className="contents lg:block lg:min-w-0 lg:flex-1 big-text:basis-full">
          <h1 id={titleId} className="num text-2xl font-bold text-balance lg:text-3xl">
            {title}
          </h1>
          {lead && <div className="col-span-full lg:mt-1">{lead}</div>}
          {english && <InEnglish className="col-span-full lg:mt-1 print:hidden">{english}</InEnglish>}
        </div>
        {keys && <div className="col-start-2 row-start-1 flex gap-2 print:hidden">{keys}</div>}
        {wideKeys && <div className={cn("col-span-full print:hidden", wideKeysClassName)}>{wideKeys}</div>}
        {next && (
          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:static lg:border-0 lg:bg-transparent lg:p-0 print:hidden">
            {next}
          </div>
        )}
      </div>
    </div>
  );
}
