"use client";

import { ChevronRight, Tag } from "lucide-react";
import { InEnglish } from "@/components/demo/InEnglish";
import { pricesWaitingWords } from "@/lib/closing/prices";
import { usePriceCount } from "./usePriceList";

/**
 * On every other screen of a tablet whose shop sells on its own scale: prices wait to be keyed in, or the shop
 * sells at the old ones. One row that stays where it is, and leads to the list; nothing opens by itself.
 */
export function PricesWaiting({ onOpen }: { onOpen: () => void }) {
  const words = pricesWaitingWords(usePriceCount());
  if (words === null) return null;
  return (
    <button type="button" onClick={onOpen} className="num flex min-h-16 w-full shrink-0 items-center gap-3 border-b border-warn/40 bg-warn-soft px-4 py-1 text-left text-warn-ink focus-visible:-outline-offset-4 max-sm:px-3">
      <Tag className="size-6 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-bold">{words}</span>
        <InEnglish as="span" inherit className="block">
          New prices to key into the scale.
        </InEnglish>
      </span>
      <ChevronRight className="size-7 shrink-0" aria-hidden />
    </button>
  );
}
