"use client";

import { ArrowRightLeft, Check, X } from "lucide-react";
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
import { CRATE_WORDS, formatCount, formatKg } from "@/lib/money";
import { shopName, type Shop } from "@/lib/shops";
import { formatDateMadrid, formatTimeMadrid, madridToday } from "@/lib/time";

type Decision = "approve" | "reject";

const SIGN_IN = loginHref("/admin");
const TOAST_MS = 3_500;

function decideTransfer(transferId: string, decision: Decision) {
  return decision === "approve" ? approveTransfer({ transfer_id: transferId }) : rejectTransfer({ transfer_id: transferId });
}

function requestedAtLabel(iso: string, today: string): string {
  const time = formatTimeMadrid(iso);
  return madridToday(new Date(iso)) === today ? `hoy ${time}` : `${formatDateMadrid(iso)} ${time}`;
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
      <Toast text={toast} onDismiss={clearToast} placement="below-header" />
      {decide.error && <ErrorNotice title="No se ha podido resolver el traspaso" error={decide.error} signInHref={SIGN_IN} />}
      {transfers.length === 0 ? (
        <Card className="p-4 text-ink-muted">No hay traspasos pendientes.</Card>
      ) : (
        transfers.map((t) => (
          <Card key={t.id} className="p-4">
            <article aria-labelledby={`transfer-${t.id}`} className="flex flex-col gap-4">
              <div className="flex items-start gap-3">
                <ArrowRightLeft className="mt-1 size-6 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0">
                  <h3 id={`transfer-${t.id}`} className="text-lg font-bold">
                    {shopName(shops, t.to_shop_id)} pide <span className="num">{formatCount(t.crates_requested, CRATE_WORDS)}</span> de{" "}
                    {t.product_name} a {shopName(shops, t.from_shop_id)}
                  </h3>
                  <p className="num text-sm text-ink-muted">
                    {formatKg(t.grams_amount)} · {requestedAtLabel(t.requested_at, today)}
                    {t.requested_by ? ` · ${t.requested_by}` : ""}
                  </p>
                </div>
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
