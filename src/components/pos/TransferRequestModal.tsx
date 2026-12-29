"use client";

import { ArrowRightLeft, X } from "lucide-react";
import { useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { useMutation } from "@/hooks/useMutation";
import { loginHref } from "@/lib/auth/login-href";
import { MAX_CRATES_PER_TRANSFER, type Product, type ShopId } from "@/lib/contracts";
import { CRATE_WEIGHT_RANGE, crateGramsOrNull } from "@/lib/crates";
import { useFeature } from "@/lib/features/client";
import { CRATE_WORDS, formatCount, formatCratesCount, formatKg, formatStockKg, gramsToCrates, UNIT_WORDS } from "@/lib/money";
import { submitTransferRequest, transferRequestedMessage } from "@/lib/pos/transfer-client";
import { casesOf, soldByUnit } from "@/lib/pos/unit-stock";
import { shopName, type Shop } from "@/lib/shops";
import { stockLabel, type ShownStock } from "@/lib/stock";
import { countedDay, countedFigure } from "./stock-words";

export interface TransferTarget {
  product: Product;
  fromShopId: ShopId;
}

/**
 * "Pedir traspaso": the till asks the owner for crates from another shop.
 * Mount with a key per (product, shop) so the form state starts fresh each time.
 * Stored and the owner alerted: onDone(message) and the till shows the toast. Stored but
 * the alert failed: the dialog stays open with the warning, so the cashier calls the owner.
 * The public demo alerts nobody by design: there a stored request is a success.
 */
export function TransferRequestModal({
  target,
  toShopId,
  shops,
  available,
  today,
  onClose,
  onDone,
}: {
  target: TransferTarget;
  toShopId: ShopId;
  shops: readonly Shop[];
  /** The stock of the shop that gives, as shownStockOf() has it. */
  available: ShownStock;
  today: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [crates, setCrates] = useState(1);
  const [unalerted, setUnalerted] = useState<string | null>(null);
  /** The demo: the request is stored and waits for the manager in Resumen. */
  const [asked, setAsked] = useState(false);
  const send = useMutation(submitTransferRequest);
  const { product, fromShopId } = target;
  const byUnit = soldByUnit(product);
  /** Grams of a crate, or units of a case. */
  const crate = byUnit ? (product.units_per_case ?? null) : crateGramsOrNull(product.default_crate_weight_grams);
  const fine = (amount: number) => (byUnit ? formatCount(amount, UNIT_WORDS) : formatKg(amount));
  const inCases = (amount: number, size: number) => formatCratesCount(byUnit ? casesOf(amount, size) : gramsToCrates(amount, size));
  const fromName = shopName(shops, fromShopId);
  // A shop with a till cannot give more than it has: the database refuses the approval.
  const fromHasTill = useFeature("till", fromShopId);
  // Only stock that is known can be shown in kilos, or be too little.
  const knownGrams = available.kind === "current" ? available.quantity.amount : null;
  const tooMany = crate !== null && knownGrams !== null && crates * crate > knownGrams;

  const submit = async () => {
    const outcome = await send.run({ from_shop_id: fromShopId, to_shop_id: toShopId, product_id: product.id, crates_requested: crates });
    if (!outcome.ok) return;
    const message = transferRequestedMessage(outcome.data, product.name, fromName);
    if (outcome.data.notification.delivered) onDone(message);
    else if (process.env.PUBLIC_DEMO === "1") setAsked(true);
    else setUnalerted(message);
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!send.pending}
      title={asked ? "Traspaso pedido" : "Pedir traspaso"}
      footer={
        asked || unalerted !== null || crate === null ? (
          <Button fullWidth size="xl" icon={<X className="size-7" aria-hidden />} onClick={onClose}>
            Cerrar
          </Button>
        ) : (
          <Button variant="primary" size="xl" fullWidth loading={send.pending} icon={<ArrowRightLeft className="size-7" aria-hidden />} onClick={() => void submit()}>
            Pedir traspaso
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-5">
        <p className="text-xl">
          De <span className="font-semibold">{fromName}</span> a <span className="font-semibold">{shopName(shops, toShopId)}</span>
        </p>
        <div>
          <p className="text-2xl font-bold">{product.name}</p>
          <p className="text-ink-muted">
            Disponible en {fromName}:{" "}
            {knownGrams === null ? (
              <span className="num font-bold text-ink">
                {/* Weighed, and the crate weight is a mistake: the kilos as they were counted. */}
                {available.kind === "counted" && crate === null && available.quantity.amount > 0 ? `${countedFigure(available)}, contado ${countedDay(available.at, today)}` : stockLabel(available, crate ?? 0, today)}
              </span>
            ) : crate === null ? (
              <span className="num font-bold text-ink">{fine(knownGrams)}</span>
            ) : (
              <>
                <span className="num font-bold text-ink">{inCases(knownGrams, crate)}</span> (<span className="num">{fine(knownGrams)}</span>)
              </>
            )}
          </p>
          {knownGrams === null && <p className="text-ink-muted">Puede haber cambiado. El encargado decidirá.</p>}
        </div>

        {crate === null && byUnit ? (
          <Notice tone="error" title="No se pueden pedir cajas">
            Nadie ha dicho cuántas unidades trae la caja de {product.name}. Avisa al encargado.
          </Notice>
        ) : crate === null ? (
          <Notice tone="error" title="No se pueden pedir cajas">
            El peso por caja de {product.name} está mal ({formatKg(product.default_crate_weight_grams)}): una caja pesa {CRATE_WEIGHT_RANGE}. Avisa al encargado para que lo corrija.
          </Notice>
        ) : asked ? (
          <div className="flex flex-col gap-2">
            <Notice tone="success">
              {formatCount(crates, CRATE_WORDS)} de {product.name}, de {fromName} a {shopName(shops, toShopId)}. Falta que el encargado {crates === 1 ? "la" : "las"} apruebe en Resumen.
            </Notice>
            <InEnglish>Requested. The manager approves it in Resumen, on the start page.</InEnglish>
          </div>
        ) : unalerted !== null ? (
          <Notice tone="warn" title="Traspaso guardado, pero sin avisar">
            {unalerted}
          </Notice>
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-lg font-semibold">Cajas a pedir</span>
            <NumberStepper value={crates} onChange={setCrates} min={1} max={MAX_CRATES_PER_TRANSFER} label="Cajas a pedir" unit={CRATE_WORDS} size="lg" disabled={send.pending} />
            <p className="num text-sm text-ink-muted">{byUnit ? `${formatCount(crates, CRATE_WORDS)} de ${formatCount(crate, UNIT_WORDS)} = ${formatCount(crates * crate, UNIT_WORDS)}` : `unos ${formatStockKg(crates * crate)}`}</p>
          </div>
        )}

        {!asked && unalerted === null && tooMany && (
          <Notice tone="warn">
            Pides más de lo que tiene {fromName} (<span className="num">{fine(knownGrams)}</span>).{" "}
            {fromHasTill ? "El encargado no podrá aprobarlo." : "El encargado decidirá."}
          </Notice>
        )}

        {send.error && <ErrorNotice error={send.error} signInHref={loginHref(`/pos/${toShopId}`)} title="No se pudo enviar" />}
      </div>
    </Modal>
  );
}
