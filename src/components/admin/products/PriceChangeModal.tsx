"use client";

import { useEffect, useRef, useState } from "react";
import { changePrice } from "@/app/admin/unloading/actions";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { useMutation } from "@/hooks/useMutation";
import { eur, keepTogether } from "@/lib/admin/figures";
import { costSum, dayWords, milli } from "@/lib/admin/last-purchase";
import { canSavePrice, keptPrice, lossSentence, shareWords, type PricingState } from "@/lib/admin/pricing";
import { bigChangeSentence, bigPriceChanges, changedMessage, reachSentence, SIGN_SENTENCE } from "@/lib/closing/price-words";
import { useFeature, useFeatures } from "@/lib/features/client";
import { formatPriceNumber, toCents } from "@/lib/money";
import type { PriceBookRow } from "@/lib/price-book";
import type { Shop } from "@/lib/shops";
import { addDays, formatTimeMadrid, madridToday } from "@/lib/time";
import { UNLOADING_SIGN_IN } from "../unloading/sign-in";
import { PricingFields } from "../unloading/PricingFields";
import { ProductPicker } from "./ProductPicker";

/** A delivery of the product that waits to be published. */
export interface WaitingDelivery {
  product_id: string;
  cost_per_kg: number;
}

export interface PriceChangeModalProps {
  products: readonly PriceBookRow[];
  shops: readonly Shop[];
  waiting: readonly WaitingDelivery[];
  onClose: () => void;
  /** Changed: the parent closes the dialog and shows `message` as a toast. */
  onDone: (message: string) => void;
}

/** "desde hoy a las 09:12", "desde ayer a las 09:12", "desde el 19 de diciembre" */
function sinceWords(iso: string, today: string): string {
  const day = madridToday(new Date(iso));
  if (day === today) return `desde hoy a las ${formatTimeMadrid(iso)}`;
  if (day === addDays(today, -1)) return `desde ayer a las ${formatTimeMadrid(iso)}`;
  return `desde el ${dayWords(day, today)}`;
}

/** The one product being changed: its price and nothing else, no invoice and no stock. */
function ChangeForm({ product, shops, waiting, onBack, onClose, onDone }: Omit<PriceChangeModalProps, "products" | "waiting"> & { product: PriceBookRow; waiting: WaitingDelivery | undefined; onBack: () => void }) {
  const offers = useFeature("offers");
  const keepPrice = useFeature("keep_price");
  const scaleList = useFeature("scale_price_list");
  const on = useFeatures();
  const last = product.last_purchase;
  const cost = last?.cost_per_kg ?? null;
  const current = product.price_per_kg ?? 0;
  const [pricing, setPricing] = useState<PricingState>(() => keptPrice(cost ?? 0, product.iva_percent, current));
  const [promo, setPromo] = useState(product.is_promo);
  const change = useMutation(changePrice);

  // The price is what he came to change: typing replaces it.
  useEffect(() => {
    const field = document.getElementById("direct-price");
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.select();
    }
  }, []);

  const price = pricing.price;
  const valid = price !== null && canSavePrice(pricing);
  const moved = valid && toCents(price) !== toCents(current);
  const ready = valid && (moved || promo !== product.is_promo);
  const [big] = moved ? bigPriceChanges([{ name: product.name, from: current, to: price }]) : [];
  const today = madridToday();
  const share = lossSentence(pricing) === null ? shareWords(pricing) : null;
  // A second Enter before the dialog has redrawn must not save twice.
  const saving = useRef(false);
  const sum = cost !== null && product.iva_percent !== null ? costSum(cost, product.iva_percent, null) : null;
  const costNote =
    sum === null || !last
      ? "Sin coste apuntado: no se puede decir el margen."
      : `Te cuesta ${milli(sum.cost)} €/kg con IVA y recargo, según la compra del ${dayWords(last.invoice_date, today)}.${share === null ? "" : ` Ganas el ${share}.`}`;

  const save = async () => {
    if (!ready || price === null || saving.current) return;
    saving.current = true;
    const outcome = await change.run({ product_id: product.product_id, price_per_kg: price, ...(offers && promo !== product.is_promo ? { is_promo: promo } : {}) });
    if (outcome.ok) onDone(changedMessage(product.name, price));
    else saving.current = false;
  };

  return (
    <Modal
      open
      size="lg"
      dismissible={!change.pending}
      onClose={onClose}
      title={product.name}
      footer={
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <Button size="lg" disabled={change.pending} onClick={onBack}>
            Otro producto
          </Button>
          <Button variant="primary" size="lg" loading={change.pending} disabled={!ready} onClick={save}>
            {valid ? `Cambiar a ${formatPriceNumber(price)} €/kg` : "Cambiar el precio"}
          </Button>
        </div>
      }
    >
      <form
        noValidate
        className="num flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {/* With more than one field, Enter submits only a form that has a submit button. */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden />
        {change.error && <ErrorNotice title="No se ha cambiado el precio" error={change.error} signInHref={UNLOADING_SIGN_IN} />}
        <p>
          Ahora, {formatPriceNumber(current)} €/kg{product.price_since ? ` ${sinceWords(product.price_since, today)}` : ""}.
          {product.before?.price_per_kg != null && ` Antes, ${eur(toCents(product.before.price_per_kg))}.`}
        </p>
        <PricingFields
          idPrefix="direct"
          state={pricing}
          onChange={setPricing}
          isPromo={promo}
          onPromoChange={setPromo}
          disabled={change.pending}
          priceOnly={sum === null}
          costNote={costNote}
        />
        {waiting && (
          <p className="text-ink-muted">
            {keepTogether(
              `Hay una entrega de este producto sin publicar, a ${eur(toCents(waiting.cost_per_kg))} €/kg: ${keepPrice ? "mira su precio antes de publicarla." : "al publicarla, el precio cambia otra vez."}`,
            )}
          </p>
        )}
        <p>
          {reachSentence(
            shops.map((s) => ({ id: s.id, till: on("till", s.id) })),
            "Sale",
            false,
          )}{" "}
          {SIGN_SENTENCE}
          {scaleList && " Sale también en la lista para ponerlo a mano."}
        </p>
        {big && <Notice tone="warn">{keepTogether(bigChangeSentence(big))}</Notice>}
      </form>
    </Modal>
  );
}

/** "Cambiar un precio": pick a product, then its new price. */
export function PriceChangeModal({ products, shops, waiting, onClose, onDone }: PriceChangeModalProps) {
  const [productId, setProductId] = useState<string | null>(null);
  // Goods sold by unit have their own fields; they come with packaged goods.
  const published = products.filter((p) => p.is_active && p.sold_by === "weight");
  const product = published.find((p) => p.product_id === productId);
  if (product) {
    return (
      <ChangeForm
        key={product.product_id}
        product={product}
        shops={shops}
        waiting={waiting.find((w) => w.product_id === product.product_id)}
        onBack={() => setProductId(null)}
        onClose={onClose}
        onDone={onDone}
      />
    );
  }
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title="Cambiar un precio"
      footer={
        <div className="flex sm:justify-end">
          <Button size="lg" onClick={onClose} className="max-sm:w-full">
            Cancelar
          </Button>
        </div>
      }
    >
      <ProductPicker products={published} onPick={setProductId} />
    </Modal>
  );
}
