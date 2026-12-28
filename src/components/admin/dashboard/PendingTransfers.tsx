"use client";

import { Check, X } from "lucide-react";
import { useState } from "react";
import { approveTransfer, rejectTransfer } from "@/app/admin/actions";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { useMutation } from "@/hooks/useMutation";
import { useTransient } from "@/hooks/useTransient";
import { kg } from "@/lib/admin/figures";
import type { PendingTransferDto } from "@/lib/admin/types";
import { loginHref } from "@/lib/auth/login-href";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import { shopLabel, shopName, type Shop } from "@/lib/shops";
import { formatLongDayEs, formatTimeMadrid, madridToday } from "@/lib/time";
import { CountPill } from "../CountPill";

type Decision = "approve" | "reject";

const SIGN_IN = loginHref("/admin");

function decideTransfer(transferId: string, decision: Decision) {
  return decision === "approve" ? approveTransfer({ transfer_id: transferId }) : rejectTransfer({ transfer_id: transferId });
}

function requestedAt(iso: string, today: string): string {
  const day = madridToday(new Date(iso));
  return `${day === today ? "hoy" : `el ${formatLongDayEs(day)}`} a las ${formatTimeMadrid(iso)}`;
}

/**
 * Who asked, when it adds something: the requesting shop's own till ("Caja Shop 1", as the server
 * records it, or with the shop's configured name) only repeats the row's first words.
 */
function requester(transfer: PendingTransferDto, shops: readonly Shop[]): string {
  const till = [`Caja ${shopLabel(transfer.to_shop_id)}`, `Caja ${shopName(shops, transfer.to_shop_id)}`];
  return !transfer.requested_by || till.includes(transfer.requested_by) ? "" : ` por ${transfer.requested_by}`;
}

/** Shops asking each other for crates: one row each, decided in place. With none, one quiet sentence. */
export function PendingTransfers({ transfers, shops, today }: { transfers: readonly PendingTransferDto[]; shops: readonly Shop[]; today: string }) {
  const decide = useMutation(decideTransfer);
  const [target, setTarget] = useState<{ id: string; decision: Decision } | null>(null);
  const [toast, showToast, clearToast] = useTransient<string>(TOAST_MS);

  const resolve = async (transfer: PendingTransferDto, decision: Decision) => {
    setTarget({ id: transfer.id, decision });
    const outcome = await decide.run(transfer.id, decision);
    if (outcome.ok) showToast(outcome.data.message);
  };
  const key = (transfer: PendingTransferDto, decision: Decision) => ({
    size: "lg" as const,
    loading: decide.pending && target?.id === transfer.id && target.decision === decision,
    disabled: decide.pending,
    onClick: () => resolve(transfer, decision),
    className: "sm:min-w-38",
  });

  return (
    <section aria-labelledby={transfers.length > 0 ? "transfers-heading" : undefined} aria-label={transfers.length > 0 ? undefined : "Traspasos"} className="max-w-[62rem]">
      <Toast text={toast} onDismiss={clearToast} placement="owner" />
      {decide.error && (
        <div className="mb-3 max-w-[40rem]">
          <ErrorNotice title="No se ha podido resolver el traspaso" error={decide.error} signInHref={SIGN_IN} />
        </div>
      )}
      {transfers.length === 0 ? (
        <p className="text-ink-muted">No hay traspasos pendientes.</p>
      ) : (
        <>
          <h2 id="transfers-heading" className="mb-3 flex items-center gap-2 text-xl font-bold">
            Traspasos pendientes
            <CountPill count={transfers.length} />
          </h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {transfers.map((t) => (
              <li key={t.id}>
                <article aria-labelledby={`transfer-${t.id}`} className="flex min-h-20 gap-x-6 gap-y-3 py-2 pr-2 pl-4 max-md:flex-col max-md:px-3 max-md:py-3 md:items-center">
                  <div className="min-w-0 flex-1">
                    <h3 id={`transfer-${t.id}`} className="num leading-6 font-semibold text-pretty">
                      {displayShopName(shops, t.to_shop_id)} pide {formatCount(t.crates_requested, CRATE_WORDS)} de {t.product_name} a {displayShopName(shops, t.from_shop_id)}
                    </h3>
                    <p className="num text-sm text-ink-muted">
                      {kg(t.grams_amount)} kg, pedido{requester(t, shops)} {requestedAt(t.requested_at, today)}
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 md:flex">
                    <Button {...key(t, "reject")} icon={<X className="size-6 text-alert" aria-hidden />}>
                      Rechazar
                    </Button>
                    <Button {...key(t, "approve")} icon={<Check className="size-6 text-primary" aria-hidden />}>
                      Aprobar
                    </Button>
                  </div>
                </article>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
