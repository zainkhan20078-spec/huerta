"use client";

import { CloudOff, LogIn, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { buttonClass } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/StatusPill";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import { loginHref } from "@/lib/auth/login-href";
import { cn } from "@/lib/cn";
import type { ShopId } from "@/lib/contracts";
import { formatInt } from "@/lib/money";
import type { QueuePill } from "@/lib/offline/sync-status";
import { FailedSalesModal } from "./FailedSalesModal";

function PillIcon({ pill }: { pill: QueuePill }) {
  if (pill.syncing) return <RefreshCw className="animate-spin motion-reduce:animate-none" aria-hidden />;
  if (pill.tone === "warn") return <CloudOff aria-hidden />;
  return null;
}

/** An alarm that needs the cashier: a solid red key, a 64 px icon on phones. */
const ALARM = cn(buttonClass({ variant: "danger", size: "md" }), "ml-auto max-sm:ml-0 max-sm:size-16 max-sm:shrink-0 max-sm:gap-1 max-sm:px-0");

/** Phones hide the words, so the number of sales waiting goes beside the icon. */
function PhoneCount({ count }: { count: number | null }) {
  if (count === null) return null;
  return (
    <span aria-hidden className="num text-base font-bold sm:hidden">
      {formatInt(count)}
    </span>
  );
}

/**
 * Sale queue status, at the right of the top bar's second row. Quiet while all is well (and
 * hidden on phones); amber while offline; a red key when sales were refused (opens the list) or
 * the session ended (goes to the PIN screen). Each key's name says what the tap does.
 */
export function SyncStatus({ queue, shopId }: { queue: SaleQueueApi; shopId: ShopId }) {
  const [open, setOpen] = useState(false);
  const pill = queue.pill;

  return (
    <>
      {pill.tone === "ok" && (
        <div className="ml-auto inline-flex min-h-16 items-center max-sm:hidden">
          <StatusPill tone="ok" icon={pill.syncing ? <PillIcon pill={pill} /> : undefined}>
            {pill.label}
          </StatusPill>
        </div>
      )}
      {pill.tone === "warn" && (
        <div className="ml-auto inline-flex min-h-16 items-center text-warn-ink max-sm:ml-0 max-sm:size-16 max-sm:shrink-0 max-sm:justify-center max-sm:gap-1 max-sm:rounded-key max-sm:border max-sm:border-warn/40 max-sm:bg-warn-soft">
          <StatusPill tone="warn" icon={<PillIcon pill={pill} />} className="max-sm:border-0 max-sm:p-0 max-sm:[&>svg]:size-7">
            <span className="max-sm:sr-only">{pill.label}</span>
          </StatusPill>
          <PhoneCount count={pill.count} />
        </div>
      )}
      {pill.action === "login" && (
        <Link href={loginHref(`/pos/${shopId}`)} aria-label={`${pill.label}. Introducir el PIN`} className={ALARM}>
          <LogIn className="size-6 shrink-0" aria-hidden />
          <span className="max-sm:sr-only">{pill.label}</span>
          <PhoneCount count={pill.count} />
        </Link>
      )}
      {pill.action === "failed" && (
        <button type="button" onClick={() => setOpen(true)} className={ALARM}>
          <TriangleAlert className="size-6 shrink-0" aria-hidden />
          <span className="max-sm:sr-only">{pill.label}</span>
          <PhoneCount count={pill.count} />
        </button>
      )}
      {/* The red keys are not live regions themselves: announce the alarm when it appears. */}
      <span role="status" className="sr-only">
        {pill.tone === "error" ? pill.label : ""}
      </span>
      {/* Stays open when a retry empties the list, so the cashier sees what the retry did. */}
      {open && <FailedSalesModal queue={queue} onClose={() => setOpen(false)} />}
    </>
  );
}
