"use client";

import { Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { useMutation } from "@/hooks/useMutation";
import { playErrorTone } from "@/lib/audio/chime";
import { loginHref } from "@/lib/auth/login-href";
import type { ShopId } from "@/lib/contracts";
import type { SpoilageResponse } from "@/lib/pos/schemas";
import { SPOILAGE_OFFLINE_MESSAGE, spoilageSummary, submitSpoilage, TYPED_WEIGHT_NOTE, type SpoilageTarget } from "@/lib/pos/spoilage-client";
import { shopName, type Shop } from "@/lib/shops";

/**
 * "Registrar merma" confirmation. Online only. Mount with key={target.eventId}
 * so each confirmation starts fresh; every retry reuses the event id.
 */
export function SpoilageConfirmModal({
  target,
  shopId,
  shops,
  online,
  onClose,
  onRecorded,
}: {
  target: SpoilageTarget;
  shopId: ShopId;
  shops: readonly Shop[];
  online: boolean;
  onClose: () => void;
  /** Stored: the till applies the ledger row to its stock and shows the confirmation. */
  onRecorded: (result: SpoilageResponse, target: SpoilageTarget) => void;
}) {
  const record = useMutation(submitSpoilage);
  const shop = shopName(shops, shopId);

  const submit = async () => {
    const note = target.typed ? TYPED_WEIGHT_NOTE : undefined;
    const outcome = await record.run({ event_id: target.eventId, shop_id: shopId, product_id: target.product.id, grams: target.grams, note }, { online });
    if (outcome.ok) onRecorded(outcome.data, target);
    else playErrorTone();
  };

  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!record.pending}
      title="Registrar merma"
      footer={
        <div className="grid grid-cols-[auto_1fr] gap-3">
          <Button size="lg" icon={<X className="size-6" aria-hidden />} disabled={record.pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button size="lg" variant="danger" loading={record.pending} icon={<Trash2 className="size-6" aria-hidden />} onClick={() => void submit()}>
            Registrar merma
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="num text-2xl font-bold">{spoilageSummary(target.grams, target.product.name, shop)}</p>
        <p className="text-lg text-ink-muted">Se descuenta del stock de {shop}. No se cobra nada.</p>
        {!online && !record.error && <Notice tone="warn">{SPOILAGE_OFFLINE_MESSAGE}</Notice>}
        {record.error && <ErrorNotice error={record.error} signInHref={loginHref(`/pos/${shopId}`)} title="No se pudo registrar la merma" />}
      </div>
    </Modal>
  );
}
