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
import type { Entry } from "@/lib/offline/outbox";
import { tillPill, type QueuePill } from "@/lib/offline/sync-status";
import { useTillStored } from "./closing/offline-note";
import { FailedSalesModal } from "./FailedSalesModal";
import { PendingModal } from "./pending/PendingModal";
import { useTill } from "./till-context";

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

/** The words of a red key: shorter below 1280 px where they would push the other keys to a second row. */
function KeyLabel({ pill }: { pill: Pick<QueuePill, "label" | "short"> }) {
  return (
    <span className="max-sm:sr-only low:sr-only">
      {pill.short ? (
        <>
          <span className="max-xl:sr-only">{pill.label}</span>
          <span aria-hidden className="xl:hidden">
            {pill.short}
          </span>
        </>
      ) : (
        pill.label
      )}
    </span>
  );
}

const AMBER =
  "ml-auto inline-flex min-h-16 items-center text-warn-ink max-sm:ml-0 max-sm:size-16 max-sm:shrink-0 max-sm:justify-center max-sm:gap-1 max-sm:rounded-key max-sm:border max-sm:border-warn/40 max-sm:bg-warn-soft low:ml-0 low:size-16 low:shrink-0 low:justify-center low:gap-1 low:rounded-key low:border low:border-warn/40 low:bg-warn-soft";

/**
 * Takes what the keys leave of their row and never more: its width is the row's, not its words', so no sentence of it
 * puts the status on a row of its own or makes it taller, however wide another system or tablet draws text. The long
 * sentence asks how much that is (a container query). Not on phones and low windows, where the status is an icon.
 */
const WIDE = "sm:@container sm:min-w-56 sm:flex-1 sm:basis-56 sm:justify-end low:@container-normal low:min-w-16 low:flex-none low:basis-auto";

/**
 * The one status of the till, the worst first: session ended (to the PIN screen), something refused, a question,
 * offline, stock not refreshing, and otherwise all is well, said quietly (and hidden on phones). What needs a
 * look opens its list: the refused sales, or "Por enviar" once an entry is among it. Each key's name says what
 * the tap does. `onCorrect` gives the way to an entry's own form.
 */
export function SyncStatus({
  queue,
  shopId,
  catalogError = null,
  neverLoaded = false,
  onStay,
  onCorrect,
}: {
  queue: SaleQueueApi;
  shopId: ShopId;
  catalogError?: RequestError | null;
  neverLoaded?: boolean;
  onStay: () => void;
  onCorrect?: (entry: Entry) => (() => void) | undefined;
}) {
  const { outbox } = useTill();
  const [open, setOpen] = useState<"failed" | "pending" | null>(null);
  const leave = useLeaveTill(onStay);
  const stored = useTillStored(shopId, !queue.online || queue.offline || outbox.status.offline);
  const pill = tillPill(queue, { ...outbox.status, entries: outbox.all() }, queue.online, stored);
  const sessionEnded = pill.action === "login" || (catalogError !== null && isSessionError(catalogError));
  const failed = !sessionEnded && pill.tone === "error" && pill.action !== "login";
  const offline = !sessionEnded && !failed && pill.tone === "warn";
  const correct = (entry: Entry) => {
    const go = onCorrect?.(entry);
    return (
      go &&
      (() => {
        setOpen(null);
        go();
      })
    );
  };
  // Selling goes on with the stock the till has; the cashier only needs to know it may be old.
  const stale = !sessionEnded && !failed && !offline ? (neverLoaded ? "Sin catálogo: reintentando" : (catalogError?.message ?? null)) : null;
  // The long sentence is shown only where the row has room for it, and takes none of its own: see WIDE.
  const long = offline && stored && pill.hint !== undefined;
  const sessionLabel = pill.action === "login" ? pill.label : "Sesión caducada";
  const amber = (
    <>
      <StatusPill tone="warn" icon={offline && pill.label.startsWith("Sin conexión") ? <PillIcon pill={pill} /> : offline ? <TriangleAlert aria-hidden /> : <CloudOff aria-hidden />} className="max-sm:border-0 max-sm:p-0 max-sm:[&>svg]:size-7 low:border-0 low:p-0 low:[&>svg]:size-7">
        <span className="max-sm:sr-only low:sr-only">
          {offline ? pill.label : stale}
          {/* The long one asks for nothing, and "Por enviar" says it too: without room it is for screen readers only. */}
          {offline && pill.hint && <span className={cn("block text-sm leading-tight font-normal", long && "sr-only @min-[22rem]:not-sr-only @min-[22rem]:block @min-[22rem]:w-72")}>{pill.hint}</span>}
        </span>
      </StatusPill>
      {offline && <PhoneCount count={pill.count} />}
    </>
  );

  return (
    <>
      {!sessionEnded && !failed && !offline && stale === null && (
        <div className="ml-auto inline-flex min-h-16 items-center max-sm:hidden low:hidden">
          <StatusPill tone="ok" icon={pill.syncing ? <PillIcon pill={pill} /> : undefined}>
            {pill.label}
          </StatusPill>
        </div>
      )}
      {offline && pill.action === "pending" ? (
        <button type="button" aria-label={pill.label} onClick={() => setOpen("pending")} className={cn(AMBER, long && WIDE, "active:scale-[0.98]")}>
          {amber}
        </button>
      ) : (
        (offline || stale !== null) && <div className={cn(AMBER, long && WIDE)}>{amber}</div>
      )}
      {sessionEnded && (
        <Link href={loginHref(`/pos/${shopId}`)} onNavigate={leave(loginHref(`/pos/${shopId}`))} aria-label={`${sessionLabel}. Introducir el PIN`} className={ALARM}>
          <LogIn className="size-6 shrink-0" aria-hidden />
          <KeyLabel pill={pill.action === "login" ? pill : { label: sessionLabel }} />
          <PhoneCount count={pill.action === "login" ? pill.count : null} />
        </Link>
      )}
      {failed && (
        <button type="button" onClick={() => setOpen(pill.action === "failed" ? "failed" : "pending")} className={ALARM}>
          <TriangleAlert className="size-6 shrink-0" aria-hidden />
          <KeyLabel pill={pill} />
          <PhoneCount count={pill.count} />
        </button>
      )}
      {/* The red keys are not live regions themselves: announce the alarm when it appears. */}
      <span role="status" className="sr-only">
        {sessionEnded ? sessionLabel : failed || (offline && pill.action === "pending") ? pill.label : ""}
      </span>
      {/* Stays open when a retry empties the list, so the cashier sees what the retry did. */}
      {open === "failed" && <FailedSalesModal queue={queue} onClose={() => setOpen(null)} />}
      {open === "pending" && <PendingModal queue={queue} onCorrect={correct} onClose={() => setOpen(null)} />}
    </>
  );
}
