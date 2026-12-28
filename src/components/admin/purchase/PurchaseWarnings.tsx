"use client";

import { TriangleAlert } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { keepTogether } from "@/lib/admin/figures";
import type { PurchaseWarning } from "@/lib/purchase/words";
import { cn } from "@/lib/cn";
import { useCalendarEnd } from "./CalendarEnd";

/** What makes the figures come out low, in one amber notice however many there are. */
export function PurchaseWarnings({ warnings: ofTheDay, className }: { warnings: readonly PurchaseWarning[]; className?: string }) {
  const calendarEnd = useCalendarEnd();
  const warnings = calendarEnd === null ? ofTheDay : [...ofTheDay, { text: calendarEnd }];
  if (warnings.length === 0) return null;
  return (
    <div role="status" className={cn("num flex max-w-[40rem] gap-2 rounded-card border border-warn/40 bg-warn-soft px-4 py-3 text-warn-ink", className)}>
      <TriangleAlert className="size-6 shrink-0" aria-hidden />
      <ul className="flex flex-col gap-3">
        {warnings.map((w) => (
          <li key={w.text}>
            {keepTogether(w.text)}
            {w.link && (
              <div className="mt-2">
                <ButtonLink href={w.link.href} size="lg">
                  {w.link.label}
                </ButtonLink>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
