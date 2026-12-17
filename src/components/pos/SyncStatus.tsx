"use client";

import { CloudOff, LogIn, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { StatusPill } from "@/components/ui/StatusPill";
import type { SaleQueueApi } from "@/hooks/useSaleQueue";
import { loginHref } from "@/lib/auth/login-href";
import type { ShopId } from "@/lib/contracts";
import type { QueuePill } from "@/lib/offline/sync-status";
import { FailedSalesModal } from "./FailedSalesModal";

function PillIcon({ pill }: { pill: QueuePill }) {
  if (pill.syncing) return <RefreshCw className="animate-spin" aria-hidden />;
  if (pill.tone === "warn") return <CloudOff aria-hidden />;
  if (pill.tone === "error") return <TriangleAlert aria-hidden />;
  return null;
}

const TAPPABLE = "inline-flex min-h-16 items-center gap-2 rounded-xl px-1 active:scale-[0.98]";

/**
 * Queue status pill ("Online • Sincronizado" / "Modo Offline • Pendiente" / …).
 * Tapping the red error pill opens the failed-sales list; "Sesión caducada" goes to the PIN screen.
 * The accessible name of a tappable pill says both what it shows and what the tap does.
 */
export function SyncStatus({ queue, shopId }: { queue: SaleQueueApi; shopId: ShopId }) {
  const [open, setOpen] = useState(false);
  const pill = queue.pill;
  const text = pill.count !== null ? `${pill.label} (${pill.count})` : pill.label;
  const content = (
    <StatusPill tone={pill.tone} icon={<PillIcon pill={pill} />}>
      {text}
    </StatusPill>
  );

  return (
    <>
      {pill.action === "none" && <div className="inline-flex min-h-16 items-center">{content}</div>}
      {pill.action === "login" && (
        <Link href={loginHref(`/pos/${shopId}`)} aria-label={`${text}: introducir el PIN`} className={TAPPABLE}>
          {content}
          <LogIn className="size-6 text-alert" aria-hidden />
        </Link>
      )}
      {pill.action === "failed" && (
        <button type="button" onClick={() => setOpen(true)} aria-label={`${text}: ver las ventas con error`} className={TAPPABLE}>
          {content}
        </button>
      )}
      {/* Stays open when a retry empties the list, so the cashier sees what the retry did. */}
      {open && <FailedSalesModal queue={queue} onClose={() => setOpen(false)} />}
    </>
  );
}
