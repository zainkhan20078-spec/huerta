"use client";

import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { approveTransfer, rejectTransfer } from "@/app/admin/actions";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { useMutation } from "@/hooks/useMutation";
import { kg } from "@/lib/admin/figures";
import type { TransferDto } from "@/lib/admin/dashboard";
import { loginHref } from "@/lib/auth/login-href";
import { CRATE_WORDS, UNIT_WORDS, formatCount } from "@/lib/money";
import { shopLabel, shopName, type Shop } from "@/lib/shops";
import { formatLongDayEs, formatTimeMadrid, madridToday } from "@/lib/time";
import { CountPill } from "../CountPill";

type Decision = "approve" | "reject";

const SIGN_IN = loginHref("/admin");
/** No answer came, so it may have been decided all the same. Any other failure is an answer. */
const UNANSWERED: ReadonlySet<string | undefined> = new Set(["NETWORK", "DB_UNAVAILABLE", "INTERNAL_ERROR"]);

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
function requester(transfer: TransferDto, shops: readonly Shop[]): string {
  const till = [`Caja ${shopLabel(transfer.to_shop_id)}`, `Caja ${shopName(shops, transfer.to_shop_id)}`];
  return !transfer.requested_by || till.includes(transfer.requested_by) ? "" : ` por ${transfer.requested_by}`;
}

/** The answer, where the keys were and as tall as they are. The focus passes to it from the key that was pressed, so a screen reader says it. */
function Answer({ approved, focused }: { approved: boolean; focused: boolean }) {
  const text = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focused) text.current?.focus({ preventScroll: true });
  }, [focused]);
  return (
    <p ref={text} tabIndex={-1} className="flex min-h-16 items-center gap-2 rounded-key text-lg font-semibold md:px-6">
      {approved ? <Check className="size-6 text-primary" aria-hidden /> : <X className="size-6 text-alert" aria-hidden />}
      {approved ? "Aprobado" : "Rechazado"}
    </p>
  );
}

const ROW = "flex min-h-20 gap-x-6 gap-y-3 py-2 pr-2 pl-4 max-md:flex-col max-md:px-3 max-md:py-3 md:items-center";

/**
 * Shops asking each other for crates: one row each, decided in place. A decided one stays there
 * with its answer until a later visit (loadTransfers), so nothing moves and nothing is covered.
 */
export function PendingTransfers({ transfers, shops, today }: { transfers: readonly TransferDto[]; shops: readonly Shop[]; today: string }) {
  const decide = useMutation(decideTransfer);
  const [target, setTarget] = useState<{ id: string; decision: Decision } | null>(null);
  const [already, setAlready] = useState<string | null>(null);
  const waiting = transfers.filter((t) => t.status === "pending").length;
  const unanswered = UNANSWERED.has(decide.error?.code);

  const resolve = async (transfer: TransferDto, decision: Decision) => {
    setTarget({ id: transfer.id, decision });
    const outcome = await decide.run(transfer.id, decision);
    // Decided long ago from a message: its row goes, so this says why.
    setAlready(outcome.ok && outcome.data.already_resolved ? outcome.data.message : null);
  };
  const key = (transfer: TransferDto, decision: Decision) => ({
    size: "lg" as const,
    loading: decide.pending && target?.id === transfer.id && target.decision === decision,
    disabled: decide.pending,
    onClick: () => resolve(transfer, decision),
    className: "sm:min-w-38",
  });

  if (transfers.length === 0 && already === null && decide.error === null) return null;
  return (
    <section aria-labelledby="transfers-heading" className="max-w-[62rem]">
      {decide.error && (
        <div className="mb-3 max-w-[40rem]">
          <ErrorNotice title={unanswered ? "No se sabe si el traspaso se ha resuelto" : "No se ha podido resolver el traspaso"} error={decide.error} signInHref={SIGN_IN}>
            {unanswered && " Si ya estaba hecho, no se hará dos veces."}
          </ErrorNotice>
        </div>
      )}
      <h2 id="transfers-heading" className="mb-3 flex min-h-7 items-center gap-2 text-xl font-bold">
        {waiting > 0 ? "Traspasos pendientes" : "Traspasos"}
        {waiting > 0 && <CountPill count={waiting} />}
      </h2>
      {already !== null && (
        <p role="status" className="mb-3">
          {already}
        </p>
      )}
      {transfers.length > 0 && (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {transfers.map((t) => {
            const request = `${displayShopName(shops, t.to_shop_id)} pide ${formatCount(t.crates_requested, CRATE_WORDS)} de ${t.product_name} a ${displayShopName(shops, t.from_shop_id)}`;
            const details = (
              <p className="num text-sm text-ink-muted">
                {t.grams_amount === null ? formatCount(t.units_amount ?? 0, UNIT_WORDS) : `${kg(t.grams_amount)} kg`}, pedido{requester(t, shops)} {requestedAt(t.requested_at, today)}
              </p>
            );
            if (t.status !== "pending") {
              return (
                <li key={t.id} className={ROW}>
                  <div className="min-w-0 flex-1">
                    <p className="num leading-6 font-semibold text-pretty">{request}</p>
                    {details}
                  </div>
                  <Answer approved={t.status === "approved"} focused={target?.id === t.id} />
                </li>
              );
            }
            return (
              <li key={t.id}>
                <article aria-labelledby={`transfer-${t.id}`} className={ROW}>
                  <div className="min-w-0 flex-1">
                    <h3 id={`transfer-${t.id}`} className="num leading-6 font-semibold text-pretty">
                      {request}
                    </h3>
                    {details}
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
            );
          })}
        </ul>
      )}
    </section>
  );
}
