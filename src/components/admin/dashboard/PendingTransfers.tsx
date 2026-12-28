"use client";

import { Check, X } from "lucide-react";
import { useState } from "react";
import { approveTransfer, rejectTransfer } from "@/app/admin/actions";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Toast } from "@/components/ui/Toast";
import { useMutation } from "@/hooks/useMutation";
import { useTransient } from "@/hooks/useTransient";
import type { PendingTransferDto } from "@/lib/admin/types";
import { loginHref } from "@/lib/auth/login-href";
import { CRATE_WORDS, formatCount, formatStockKg } from "@/lib/money";
import { shopLabel, shopName, type Shop } from "@/lib/shops";
import { formatDateMadrid, formatTimeMadrid, madridToday } from "@/lib/time";

type Decision = "approve" | "reject";

const SIGN_IN = loginHref("/admin");
const TOAST_MS = 3_500;

function decideTransfer(transferId: string, decision: Decision) {
  return decision === "approve" ? approveTransfer({ transfer_id: transferId }) : rejectTransfer({ transfer_id: transferId });
}

function requestedAtLabel(iso: string, today: string): string {
  const time = formatTimeMadrid(iso);
  return madridToday(new Date(iso)) === today ? `hoy a las ${time}` : `el ${formatDateMadrid(iso)} a las ${time}`;
}

/**
 * Who asked, when it adds something: the requesting shop's own till ("Caja Shop 1", as the
 * server records it, or with the shop's configured name) only repeats the card's heading.
 */
function Requester({ transfer, shops }: { transfer: PendingTransferDto; shops: readonly Shop[] }) {
  const till = [`Caja ${shopLabel(transfer.to_shop_id)}`, `Caja ${shopName(shops, transfer.to_shop_id)}`];
  if (!transfer.requested_by || till.includes(transfer.requested_by)) return null;
  return <p className="text-sm text-ink-muted">Pedido por {transfer.requested_by}</p>;
}

/** Pending inter-shop transfer requests, each with big Aprobar / Rechazar buttons. */
export function PendingTransfers({ transfers, shops, today }: { transfers: readonly PendingTransferDto[]; shops: readonly Shop[]; today: string }) {
  const decide = useMutation(decideTransfer);
  const [target, setTarget] = useState<{ id: string; decision: Decision } | null>(null);
  const [toast, showToast, clearToast] = useTransient<string>(TOAST_MS);

  const resolve = async (transfer: PendingTransferDto, decision: Decision) => {
    setTarget({ id: transfer.id, decision });
    const outcome = await decide.run(transfer.id, decision);
    if (outcome.ok) showToast(outcome.data.message);
  };
  const isLoading = (id: string, decision: Decision) => decide.pending && target?.id === id && target.decision === decision;

  return (
    <div className="flex flex-col gap-3">
      <Toast text={toast} onDismiss={clearToast} placement="owner" />
      {decide.error && <ErrorNotice title="No se ha podido resolver el traspaso" error={decide.error} signInHref={SIGN_IN} />}
      {transfers.length === 0 ? (
        <Card className="p-4 text-ink-muted">No hay traspasos pendientes.</Card>
      ) : (
        transfers.map((t) => (
          <Card key={t.id} className="p-4">
            <article aria-labelledby={`transfer-${t.id}`} className="flex flex-col gap-4">
              <div className="min-w-0">
                <h3 id={`transfer-${t.id}`} className="text-lg font-bold text-pretty">
                  {shopName(shops, t.to_shop_id)} pide <span className="num">{formatCount(t.crates_requested, CRATE_WORDS)}</span> de {t.product_name} a{" "}
                  {shopName(shops, t.from_shop_id)}
                </h3>
                <p className="num text-sm text-ink-muted">
                  {formatStockKg(t.grams_amount)}, pedido {requestedAtLabel(t.requested_at, today)}
                </p>
                <Requester transfer={t} shops={shops} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Button
                  variant="primary"
                  size="lg"
                  icon={<Check className="size-6" aria-hidden />}
                  loading={isLoading(t.id, "approve")}
                  disabled={decide.pending}
                  onClick={() => resolve(t, "approve")}
                >
                  Aprobar
                </Button>
                <Button
                  variant="secondary"
                  size="lg"
                  icon={<X className="size-6 text-alert" aria-hidden />}
                  loading={isLoading(t.id, "reject")}
                  disabled={decide.pending}
                  onClick={() => resolve(t, "reject")}
                >
                  Rechazar
                </Button>
              </div>
            </article>
          </Card>
        ))
      )}
    </div>
  );
}
