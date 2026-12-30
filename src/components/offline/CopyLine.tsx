"use client";

import { CloudOff } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { cn } from "@/lib/cn";
import { serverNow } from "@/lib/offline-pages/copy";
import { ageText, nowText, savedText } from "@/lib/offline-pages/words";
import type { CopyMeta } from "@/lib/offline-pages/worker";

const TICK_MS = 20_000;
function everyMoment(listener: () => void): () => void {
  const timer = setInterval(listener, TICK_MS);
  return () => clearInterval(timer);
}

function DeviceClock() {
  const now = useSyncExternalStore(everyMoment, () => nowText(Date.now()), () => "");
  return <span className="num text-sm">En esta tablet es {now}.</span>;
}

/**
 * "Sin red. Datos de ayer a las 21:40.": on a page opened without a network, until its data is of now. `lead`: why it is
 * still old, once the network is back. `dated`: at the till, with the whole date and with what the tablet takes for now:
 * after a power cut its clock may be days wrong, "ayer" with it, and only a person can tell. One row from 1024 px up, and no taller than its text on a low
 * tablet a second one cuts the newest line of the ticket.
 */
export function CopyLine({ copy, lead = "Sin red", dated = false, className, action }: { copy: CopyMeta | null; lead?: string; dated?: boolean; className?: string; action?: ReactNode }) {
  if (copy === null) return null;
  return (
    <div role="status" className={cn("flex items-start gap-3 border-b border-warn/40 bg-warn-soft px-4 py-1.5 snug:py-0 font-semibold text-warn-ink print:hidden", className)}>
      <CloudOff className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className={cn("num", dated && "max-sm:text-sm")}>
          {lead}. Datos {dated ? `del ${savedText(copy.at)}` : ageText(copy.at, serverNow(copy))}.
        </span>
        {dated && <DeviceClock />}
        <InEnglish as="span" inherit className={dated ? "max-xl:hidden" : "max-sm:hidden"}>
          Shown: what this device saw last.
        </InEnglish>
        {action}
      </div>
    </div>
  );
}
