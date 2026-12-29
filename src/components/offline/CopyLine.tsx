"use client";

import { CloudOff } from "lucide-react";
import type { ReactNode } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { cn } from "@/lib/cn";
import { serverNow } from "@/lib/offline-pages/copy";
import { ageText } from "@/lib/offline-pages/words";
import type { CopyMeta } from "@/lib/offline-pages/worker";

/** `lead`: why the data is still old, once the network is back. */
/** "Sin red. Datos de ayer a las 21:40.": on a page opened without a network, until its data is of now. */
export function CopyLine({ copy, lead = "Sin red", className, action }: { copy: CopyMeta | null; lead?: string; className?: string; action?: ReactNode }) {
  if (copy === null) return null;
  return (
    <div role="status" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warn/40 bg-warn-soft px-4 py-1.5 font-semibold text-warn-ink print:hidden", className)}>
      <CloudOff className="size-5 shrink-0" aria-hidden />
      <span className="num">{lead}. Datos {ageText(copy.at, serverNow(copy))}.</span>
      <InEnglish as="span" inherit className="max-sm:hidden">
        Shown: what this device saw last.
      </InEnglish>
      {action}
    </div>
  );
}
