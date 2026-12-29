"use client";

import { useState } from "react";
import { MinimumField } from "@/components/admin/products/MinimumField";
import { OfferFields, offerFrom, offerInput, offerProblem } from "@/components/admin/products/OfferFields";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { ResolvedDraft } from "@/lib/admin/drafts";
import { useFeature } from "@/lib/features/client";
import { formatPriceNumber, type Offer } from "@/lib/money";

/** The offer and the minimum of a delivery by the case. They wait on the device and go with "Publicar". */
export function OfferMinModal({ draft, onSave, onClose }: { draft: ResolvedDraft; onSave: (terms: { offer?: Offer | null; min?: number | null }) => void; onClose: () => void }) {
  const offers = useFeature("offers");
  const unit = draft.unit;
  const [input, setInput] = useState(() => offerInput(unit?.offer ?? null));
  const [min, setMin] = useState(() => (unit?.min == null ? "" : String(unit.min)));
  const price = draft.pricing.price;
  const problem = offers ? offerProblem(input, price) : null;
  const save = () => {
    const offer = offerFrom(input);
    if (problem !== null || offer === undefined) return;
    const least = min === "" ? null : Number(min);
    onSave({
      // Only what he has changed: what is sent replaces what another device may have set meanwhile.
      ...(offers && (offer?.units !== unit?.offer?.units || offer?.price !== unit?.offer?.price) ? { offer } : {}),
      ...(least !== (unit?.min ?? null) ? { min: least } : {}),
    });
  };
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={draft.line.product_name}
      footer={
        <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
          <Button size="lg" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" size="lg" disabled={problem !== null} onClick={save}>
            Guardar
          </Button>
        </div>
      }
    >
      <form
        noValidate
        className="num flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden />
        <p>Precio por unidad: {price === null || price <= 0 ? "s/d" : `${formatPriceNumber(price)} €`}</p>
        {offers && <OfferFields idPrefix="draft" value={input} onChange={setInput} unitPrice={price} cost={draft.pricing.cost > 0 ? draft.pricing.cost : null} iva={draft.pricing.iva} />}
        <MinimumField idPrefix="draft" value={min} onChange={setMin} />
      </form>
    </Modal>
  );
}
