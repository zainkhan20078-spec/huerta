"use client";

import { TriangleAlert } from "lucide-react";
import { CLOCK_WARNING_MS } from "@/lib/closing/clock";
import { formatTimeMadrid } from "@/lib/time";
import { useTill } from "../till-context";

/**
 * A clock that is minutes off is put right by hand, by whoever holds the tablet. One thin line, so that
 * "Cobrar" stays where it is on a low screen. Every poll draws it again.
 */
export function ClockNotice() {
  const { clock } = useTill();
  if (Math.abs(clock.wrongBy()) < CLOCK_WARNING_MS) return null;
  return (
    <p role="status" className="flex items-center gap-2 border-b border-warn/40 bg-warn-soft px-4 py-1 text-sm font-semibold text-warn-ink max-sm:px-2">
      <TriangleAlert className="size-5 shrink-0" aria-hidden />
      <span className="num">La hora de esta tablet está mal. Son las {formatTimeMadrid(clock.now())}. Cámbiala en los ajustes.</span>
    </p>
  );
}
