"use client";

import { PackagePlus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { createManualItem } from "@/app/admin/unloading/actions";
import { MinimumField } from "@/components/admin/products/MinimumField";
import { OfferFields, offerFrom, offerInput, offerProblem, type OfferInput } from "@/components/admin/products/OfferFields";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { TextField } from "@/components/ui/TextField";
import { useMutation } from "@/hooks/useMutation";
import { totalCrates } from "@/lib/admin/drafts";
import { eur } from "@/lib/admin/figures";
import { buildManualUnitInput, initialManualUnitForm, knownUnitProduct, manualUnitPricing, manualUnitRate, unitsPerCaseOf, type ManualUnitErrors, type ManualUnitForm } from "@/lib/admin/manual-unit-item";
import { lossSentence, shareWords } from "@/lib/admin/pricing";
import { useFeature } from "@/lib/features/client";
import { CRATE_WORDS, formatCount, formatInt, toCents, UNIT_WORDS } from "@/lib/money";
import { randomUuid } from "@/lib/pos/device";
import { RateChooser } from "./RateChooser";
import { UNLOADING_SIGN_IN } from "./sign-in";
import type { ManualItemModalProps } from "./ManualItemModal";

/** "Añadir a mano", "Por unidades": the case, what it cost, the price of one unit, the offer and the minimum. */
export function ManualUnitModal({ shops, products, onClose, onDone, chooser }: ManualItemModalProps & { chooser: ReactNode }) {
  const keepPrice = useFeature("keep_price");
  const offers = useFeature("offers");
  const [form, setForm] = useState<ManualUnitForm>(initialManualUnitForm);
  const [offer, setOffer] = useState<OfferInput | null>(null);
  const [errors, setErrors] = useState<ManualUnitErrors>({});
  const create = useMutation(createManualItem);
  const sent = useRef<{ content: string; id: string } | null>(null);
  const update = (patch: Partial<ManualUnitForm>) => setForm((f) => ({ ...f, ...patch }));

  const known = knownUnitProduct(form, products);
  const pricing = manualUnitPricing(form, products, keepPrice);
  const rate = manualUnitRate(form, products);
  const perCase = unitsPerCaseOf(form);
  const crates = totalCrates(form.crates);
  // What the shops have, until he types an offer of his own.
  const shown = offer ?? offerInput(known?.offer_units != null && known.offer_price != null ? { units: known.offer_units, price: known.offer_price } : null);
  const price = pricing.cost > 0 || form.priceInput !== "" || known ? pricing.price : null;
  const share = pricing.cost > 0 ? shareWords(pricing) : null;
  const loss = pricing.cost > 0 ? lossSentence(pricing, "unidad") : null;

  const submit = async () => {
    create.reset();
    const typed = offer === null ? null : offerFrom(offer);
    if (offer !== null && offers && offerProblem(offer, price) !== null) {
      setErrors({ offer: offerProblem(offer, price) ?? undefined });
      return;
    }
    const built = buildManualUnitInput({ ...form, offer: offers ? (typed ?? null) : null }, products, keepPrice);
    setErrors(built.ok ? {} : built.fieldErrors);
    if (!built.ok) {
      requestAnimationFrame(() => document.querySelector('dialog[open] [aria-invalid="true"]')?.scrollIntoView({ block: "center" }));
      return;
    }
    const content = JSON.stringify(built.input);
    if (sent.current?.content !== content) sent.current = { content, id: randomUuid() };
    const outcome = await create.run({ ...built.input, request_id: sent.current.id });
    if (outcome.ok) onDone({ id: outcome.data.invoice_line_id, name: built.input.product_name });
  };

  return (
    <Modal
      open
      size="lg"
      dismissible={!create.pending}
      onClose={onClose}
      title="Añadir producto a mano"
      footer={
        <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
          <Button variant="secondary" size="lg" disabled={create.pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" size="lg" icon={<PackagePlus className="size-6" aria-hidden />} loading={create.pending} onClick={() => void submit()}>
            Añadir
          </Button>
        </div>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden />
        {create.error && <ErrorNotice title="No se ha podido añadir" error={create.error} signInHref={UNLOADING_SIGN_IN} />}
        {chooser}

        <TextField id="unit-name" label="Producto" value={form.productName} onValueChange={(productName) => update({ productName })} error={errors.product_name} placeholder="Ej.: Refresco de cola 2 L" maxLength={80} />

        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <TextField
            id="unit-case"
            label="Unidades por caja"
            suffix="uds"
            numeric
            inputMode="numeric"
            value={form.unitsPerCaseInput}
            onValueChange={(raw) => update({ unitsPerCaseInput: raw.replace(/\D/g, "") })}
            error={errors.units_per_case}
            hint={known?.units_per_case != null ? `La última vez la caja traía ${formatInt(known.units_per_case)}.` : undefined}
          />
          <TextField
            id="unit-cost"
            label="Coste de una caja"
            suffix="€"
            numeric
            inputMode="decimal"
            value={form.costInput}
            onValueChange={(costInput) => update({ costInput })}
            error={errors.cost_per_case}
            hint={pricing.cost > 0 ? `${eur(toCents(pricing.cost))} €/ud. Como en la factura, sin IVA ni recargo.` : "Como en la factura, sin IVA ni recargo."}
            placeholder="0,00"
          />
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold text-ink-muted">IVA</legend>
          <RateChooser label="IVA" selected={rate} onChoose={(chosenIva) => update({ chosenIva })} />
          {errors.iva_percent && rate === null && <p className="text-sm font-semibold text-alert-ink">{errors.iva_percent}</p>}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold text-ink-muted">
            Cajas por tienda (<span className="num">{formatInt(crates)}</span> en total
            {perCase !== null && crates > 0 && <span className="num">, {formatCount(crates * perCase, UNIT_WORDS)}</span>})
          </legend>
          {shops.map((shop) => (
            <div key={shop.id} className="flex flex-col gap-2">
              <span className="font-semibold">{displayShopName(shops, shop.id)}</span>
              <NumberStepper label={`Cajas para ${displayShopName(shops, shop.id)}`} unit={CRATE_WORDS} min={0} max={10_000} value={form.crates[shop.id]} onChange={(n) => update({ crates: { ...form.crates, [shop.id]: n } })} />
            </div>
          ))}
          {errors.crates_by_shop && <p className="text-sm font-semibold text-alert-ink">{errors.crates_by_shop}</p>}
        </fieldset>

        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
          <TextField
            id="unit-markup"
            label="Margen sobre coste (%)"
            suffix="%"
            numeric
            inputMode="decimal"
            disabled={rate === null || pricing.cost <= 0}
            value={pricing.cost > 0 && rate !== null ? pricing.markupInput : ""}
            onValueChange={(markupInput) => update({ markupInput, priceInput: "" })}
          />
          <TextField
            id="unit-price"
            label="Precio por unidad"
            suffix="€/ud"
            numeric
            inputMode="decimal"
            disabled={rate === null}
            placeholder="0,00"
            value={price === null && form.priceInput === "" ? "" : pricing.priceInput}
            onValueChange={(priceInput) => update({ priceInput, markupInput: "" })}
            error={errors.pricing}
            hint={loss ?? (share === null ? undefined : `Ganas el ${share}.`)}
          />
        </div>

        <MinimumField idPrefix="unit" value={form.minInput} onChange={(minInput) => update({ minInput })} error={errors.min_units} />

        {offers && <OfferFields idPrefix="unit" value={shown} onChange={setOffer} unitPrice={price} cost={pricing.cost > 0 ? pricing.cost : null} iva={rate} />}
        {errors.offer && <p className="text-sm font-semibold text-alert-ink">{errors.offer}</p>}

        <TextField id="unit-supplier" label="Proveedor (opcional)" value={form.supplierName} onValueChange={(supplierName) => update({ supplierName })} error={errors.supplier_name} maxLength={120} />
      </form>
    </Modal>
  );
}
