"use client";

import { Notice } from "@/components/ui/Notice";
import { CLOCK_WARNING_MS } from "@/lib/closing/clock";
import { formatTimeMadrid } from "@/lib/time";
import { useTill } from "../till-context";

/** A clock that is minutes off is put right by hand, by whoever holds the tablet. Every poll draws this again. */
export function ClockNotice({ className }: { className?: string }) {
  const { clock } = useTill();
  if (Math.abs(clock.wrongBy()) < CLOCK_WARNING_MS) return null;
  return (
    <div className={className}>
      <Notice tone="warn">
        La hora de esta tablet está mal. Son las <span className="num">{formatTimeMadrid(clock.now())}</span>. Cámbiala en los ajustes.
      </Notice>
    </div>
  );
}
