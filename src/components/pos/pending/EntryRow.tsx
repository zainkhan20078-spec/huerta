"use client";

import type { ReactNode } from "react";
import type { Entry } from "@/lib/offline/outbox";
import { whenText } from "@/lib/pos/pending-words";
import { useTill } from "../till-context";

/** One line of "Por enviar": what it is and when it was done; under it what is wrong, and the keys. */
export function PendingRow({ what, at, children }: { what: ReactNode; at?: string; children?: ReactNode }) {
  const { clock } = useTill();
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="num text-lg font-semibold">{what}</p>
        {/* A tablet whose clock is wrong timed it wrong as well. */}
        {at !== undefined && <p className="num text-ink-muted">{whenText(new Date(Date.parse(at) + clock.wrongBy()), clock.now())}</p>}
      </div>
      {children}
    </li>
  );
}

export function EntryRow({ entry, children }: { entry: Entry; children?: ReactNode }) {
  const { title, detail } = entry.label;
  return (
    <PendingRow what={detail ? `${title}: ${detail}` : title} at={entry.event.occurred_at}>
      {children}
    </PendingRow>
  );
}
