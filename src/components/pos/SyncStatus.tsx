"use client";

import { CloudOff, LogIn, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { buttonClass } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/StatusPill";
import { useLeaveTill } from "@/hooks/useLeaveTill";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import { loginHref } from "@/lib/auth/login-href";
import { isSessionError, type RequestError } from "@/lib/client/request";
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

/** An alarm that needs the cashier: a solid red key, a 64 px icon on phones and low windows. */
const ALARM = cn(buttonClass({ variant: "danger", size: "md" }), "ml-auto max-sm:ml-0 max-sm:size-16 max-sm:shrink-0 max-sm:gap-1 max-sm:px-0 low:ml-0 low:size-16 low:min-w-16 low:shrink-0 low:gap-1 low:px-0");

/** Phones hide the words, so the number of sales waiting goes beside the icon. */
function PhoneCount({ count }: { count: number | null }) {
  if (count === null) return null;
  return (
    <span aria-hidden className="num text-base font-bold sm:hidden low:inline">
      {formatInt(count)}
    </span>
  );
}

/**
 * The one status of the till, the worst first: session ended (to the PIN screen), sales refused
 * (opens the list), offline, stock not refreshing, and otherwise all is well, said quietly (and
 * hidden on phones). Each key's name says what the tap does.
 */
export function SyncStatus({ queue, shopId, catalogError = null, neverLoaded = false, onStay }: { queue: SaleQueueApi; shopId: ShopId; catalogError?: RequestError | null; neverLoaded?: boolean; onStay: () => void }) {
  const [open, setOpen] = useState(false);
  const leave = useLeaveTill(onStay);
  const pill = queue.pill;
  const sessionEnded = pill.action === "login" || (catalogError !== null && isSessionError(catalogError));
  const failed = !sessionEnded && pill.action === "failed";
  const offline = !sessionEnded && !failed && pill.tone === "warn";
  // Selling goes on with the stock the till has; the cashier only needs to know it may be old.
  const stale = !sessionEnded && !failed && !offline ? (neverLoaded ? "Sin catálogo: reintentando" : (catalogError?.message ?? null)) : null;
  const sessionLabel = pill.action === "login" ? pill.label : "Sesión caducada";

  return (
    <>
      {!sessionEnded && !failed && !offline && stale === null && (
        <div className="ml-auto inline-flex min-h-16 items-center max-sm:hidden low:hidden">
          <StatusPill tone="ok" icon={pill.syncing ? <PillIcon pill={pill} /> : undefined}>
            {pill.label}
          </StatusPill>
        </div>
      )}
      {(offline || stale !== null) && (
        <div className="ml-auto inline-flex min-h-16 items-center text-warn-ink max-sm:ml-0 max-sm:size-16 max-sm:shrink-0 max-sm:justify-center max-sm:gap-1 max-sm:rounded-key max-sm:border max-sm:border-warn/40 max-sm:bg-warn-soft low:ml-0 low:size-16 low:shrink-0 low:justify-center low:gap-1 low:rounded-key low:border low:border-warn/40 low:bg-warn-soft">
          <StatusPill tone="warn" icon={offline ? <PillIcon pill={pill} /> : <CloudOff aria-hidden />} className="max-sm:border-0 max-sm:p-0 max-sm:[&>svg]:size-7 low:border-0 low:p-0 low:[&>svg]:size-7">
            <span className="max-sm:sr-only low:sr-only">{offline ? pill.label : stale}</span>
          </StatusPill>
          {offline && <PhoneCount count={pill.count} />}
        </div>
      )}
      {sessionEnded && (
        <Link href={loginHref(`/pos/${shopId}`)} onNavigate={leave(loginHref(`/pos/${shopId}`))} aria-label={`${sessionLabel}. Introducir el PIN`} className={ALARM}>
          <LogIn className="size-6 shrink-0" aria-hidden />
          <span className="max-sm:sr-only low:sr-only">{sessionLabel}</span>
          <PhoneCount count={pill.action === "login" ? pill.count : null} />
        </Link>
      )}
      {failed && (
        <button type="button" onClick={() => setOpen(true)} className={ALARM}>
          <TriangleAlert className="size-6 shrink-0" aria-hidden />
          <span className="max-sm:sr-only low:sr-only">{pill.label}</span>
          <PhoneCount count={pill.count} />
        </button>
      )}
      {/* The red keys are not live regions themselves: announce the alarm when it appears. */}
      <span role="status" className="sr-only">
        {sessionEnded ? sessionLabel : failed ? pill.label : ""}
      </span>
      {/* Stays open when a retry empties the list, so the cashier sees what the retry did. */}
      {open && <FailedSalesModal queue={queue} onClose={() => setOpen(false)} />}
    </>
  );
}
