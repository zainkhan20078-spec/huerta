"use client";

import { ArrowRightLeft, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { useMutation } from "@/hooks/useMutation";
import { loginHref } from "@/lib/auth/login-href";
import { MAX_CRATES_PER_TRANSFER, type Product, type ShopId } from "@/lib/contracts";
import { CRATE_WORDS, formatCratesCount, formatStockKg, gramsToCrates } from "@/lib/money";
import { submitTransferRequest, transferRequestedMessage } from "@/lib/pos/transfer-client";
import { shopName, type Shop } from "@/lib/shops";

export interface TransferTarget {
  product: Product;
  fromShopId: ShopId;
}

/**
 * "Pedir traspaso": the till asks the owner for crates from another shop.
 * Mount with a key per (product, shop) so the form state starts fresh each time.
 * Stored and the owner alerted: onDone(message) and the till shows the toast. Stored but
 * the alert failed: the dialog stays open with the warning, so the cashier calls the owner.
 */
export function TransferRequestModal({
  target,
  toShopId,
  shops,
  availableGrams,
  onClose,
  onDone,
}: {
  target: TransferTarget;
  toShopId: ShopId;
  shops: readonly Shop[];
  availableGrams: number;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [crates, setCrates] = useState(1);
  const [unalerted, setUnalerted] = useState<string | null>(null);
  const send = useMutation(submitTransferRequest);
  const { product, fromShopId } = target;
  const availableCrates = gramsToCrates(availableGrams, product.default_crate_weight_grams);
  const fromName = shopName(shops, fromShopId);

  const submit = async () => {
    const outcome = await send.run({ from_shop_id: fromShopId, to_shop_id: toShopId, product_id: product.id, crates_requested: crates });
    if (!outcome.ok) return;
    const message = transferRequestedMessage(outcome.data, product.name, fromName);
    if (outcome.data.notification.delivered) onDone(message);
    else setUnalerted(message);
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!send.pending}
      title="Pedir Traspaso"
      footer={
        unalerted !== null ? (
          <Button fullWidth size="xl" icon={<X className="size-7" aria-hidden />} onClick={onClose}>
            Cerrar
          </Button>
        ) : (
          <Button variant="primary" size="xl" fullWidth loading={send.pending} icon={<ArrowRightLeft className="size-7" aria-hidden />} onClick={() => void submit()}>
            Pedir Traspaso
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
            Disponible en {fromName}: <span className="num font-bold text-ink">{formatCratesCount(availableCrates)}</span> (
            <span className="num">{formatStockKg(availableGrams)}</span>)
          </p>
        </div>

        {unalerted !== null ? (
          <Notice tone="warn" title="Traspaso guardado, pero sin avisar">
            {unalerted}
          </Notice>
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-lg font-semibold">Cajas a pedir</span>
            <NumberStepper value={crates} onChange={setCrates} min={1} max={MAX_CRATES_PER_TRANSFER} label="Cajas a pedir" unit={CRATE_WORDS} size="lg" disabled={send.pending} />
            <p className="num text-sm text-ink-muted">≈ {formatStockKg(crates * product.default_crate_weight_grams)}</p>
          </div>
        )}

        {unalerted === null && crates > availableCrates && (
          <Notice tone="warn">
            Pides más cajas de las que tiene {fromName} (<span className="num">{formatCratesCount(availableCrates)}</span>). El encargado decidirá.
          </Notice>
        )}

        {send.error && <ErrorNotice error={send.error} signInHref={loginHref(`/pos/${toShopId}`)} title="No se pudo enviar" />}
      </div>
    </Modal>
  );
}
