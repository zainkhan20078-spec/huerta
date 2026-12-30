"use client";

import { PackagePlus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { ManualUnitModal } from "./ManualUnitModal";
import { createManualItem } from "@/app/admin/unloading/actions";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { TextField } from "@/components/ui/TextField";
import { useMutation } from "@/hooks/useMutation";
import { totalCrates } from "@/lib/admin/drafts";
import { asksRate, buildManualItemInput, initialManualItemForm, manualRate, nearProduct, sameAnswer, syncManual, type ManualItemFieldErrors, type ManualItemForm } from "@/lib/admin/manual-item";
import type { PriceBookRow } from "@/lib/price-book";
import { useFeature } from "@/lib/features/client";
import { CATEGORY_BRACKETS, type CategoryBracket } from "@/lib/contracts";
import { randomUuid } from "@/lib/pos/device";
import { CRATE_WORDS, formatInt, formatStockKg, kgToGrams, parseDecimalInput } from "@/lib/money";
import { categoryLabel } from "@/lib/day-close/ledger";
import type { Shop } from "@/lib/shops";
import { PricingFields } from "./PricingFields";
import { RateChooser } from "./RateChooser";
import { UNLOADING_SIGN_IN } from "./sign-in";

export interface ManualItemModalProps {
  shops: readonly Shop[];
  /** What the shops already sell: a known name brings its rate and price. */
  products: readonly PriceBookRow[];
  onClose: () => void;
  /** Stored: the parent closes the modal, says so and waits for the list with the line. */
  onDone: (line: { id: string; name: string }) => void;
}

const CATEGORY_OPTIONS = CATEGORY_BRACKETS.map((c) => ({ value: c, label: categoryLabel(c) }));
/** Five words do not fit side by side on a phone: three over two, each row filled. */
const CATEGORY_LAYOUT =
  "sm:*:px-2 max-sm:grid max-sm:grid-cols-6 max-sm:overflow-hidden max-sm:*:col-span-2 max-sm:*:rounded-none! max-sm:*:px-1 max-sm:*:nth-3:border-r-0 max-sm:*:nth-[n+4]:col-span-3 max-sm:*:nth-[n+4]:border-t max-sm:*:nth-[n+4]:border-line";

type SoldByChoice = "weight" | "unit";
const SOLD_BY_OPTIONS: Array<{ value: SoldByChoice; label: string }> = [
  { value: "weight", label: "Por peso" },
  { value: "unit", label: "Por unidades" },
];

/** "Se vende": asked only while packaged goods are used. */
function SoldByChooser({ value, onChange }: { value: SoldByChoice; onChange: (next: SoldByChoice) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-semibold text-ink-muted">Se vende</legend>
      <SegmentedControl<SoldByChoice> label="Se vende" fullWidth value={value} onChange={onChange} options={SOLD_BY_OPTIONS} />
    </fieldset>
  );
}

/** "Añadir a mano": by weight as ever, or by the unit where packaged goods are used. */
export function ManualItemModal(props: ManualItemModalProps) {
  const packaged = useFeature("packaged_goods");
  const [soldBy, setSoldBy] = useState<SoldByChoice>("weight");
  const chooser = packaged ? <SoldByChooser value={soldBy} onChange={setSoldBy} /> : null;
  return soldBy === "unit" && packaged ? <ManualUnitModal {...props} chooser={chooser} /> : <WeighedItemModal {...props} chooser={chooser} />;
}

/** Product, cost, weight, retail price and shop crate split without AI or factura. */
function WeighedItemModal({ shops, products, onClose, onDone, chooser }: ManualItemModalProps & { chooser: ReactNode }) {
  const keepPrice = useFeature("keep_price");
  const [form, setForm] = useState<ManualItemForm>(initialManualItemForm);
  const [errors, setErrors] = useState<ManualItemFieldErrors>({});
  const create = useMutation(createManualItem);
  // One id per content: "Añadir" again after a lost answer adds nothing, a changed form is new.
  const sent = useRef<{ content: string; id: string } | null>(null);

  const update = (patch: Partial<ManualItemForm>) => setForm((f) => syncManual({ ...f, ...patch }, products, keepPrice));
  const rate = manualRate(form, products);
  const near = nearProduct(form, products);

  /** What is missing may be off the screen: bring it into view and give it the focus. */
  const goTo = (id: string) =>
    requestAnimationFrame(() => {
      const box = document.getElementById(id);
      box?.scrollIntoView({ block: "center" });
      box?.querySelector("button")?.focus({ preventScroll: true });
    });
  const crateTotal = totalCrates(form.crates);
  const totalKg = parseDecimalInput(form.totalWeightInput);
  const estimatedCrateGrams = form.crateWeightInput.trim() === "" && totalKg !== null && totalKg > 0 && crateTotal > 0 ? Math.round(kgToGrams(totalKg) / crateTotal) : null;

  const submit = async () => {
    create.reset();
    const built = buildManualItemInput(form, products);
    setErrors(built.ok ? {} : built.fieldErrors);
    if (!built.ok) {
      if (built.fieldErrors.same_as) goTo("manual-same");
      else if (built.fieldErrors.iva_percent) goTo("manual-iva");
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
          <Button variant="primary" size="lg" icon={<PackagePlus className="size-6" aria-hidden />} loading={create.pending} onClick={submit}>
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
        {create.error && <ErrorNotice title="No se ha podido añadir" error={create.error} signInHref={UNLOADING_SIGN_IN} />}

        {chooser}

        <TextField
          id="manual-name"
          label="Producto"
          value={form.productName}
          onValueChange={(v) => update({ productName: v })}
          error={errors.product_name}
          placeholder="Ej.: Tomate Daniela"
          maxLength={80}
          enterKeyHint="next"
        />

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold text-ink-muted">Categoría</legend>
          <SegmentedControl<CategoryBracket>
            label="Categoría"
            options={CATEGORY_OPTIONS}
            value={form.category}
            onChange={(category) => update({ category })}
            fullWidth
            className={CATEGORY_LAYOUT}
          />
        </fieldset>

        {near && sameAnswer(form) === undefined && (
          <fieldset id="manual-same" className="flex flex-col gap-2">
            <legend className="mb-2 font-semibold">Ya existe «{near.name}». ¿Es el mismo producto?</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button size="lg" onClick={() => update({ sameAs: { name: form.productName, same: true } })}>
                Es «{near.name}»
              </Button>
              <Button size="lg" onClick={() => update({ sameAs: { name: form.productName, same: false } })}>
                Es otro producto
              </Button>
            </div>
            {errors.same_as && <p className="text-sm font-semibold text-alert-ink">{errors.same_as}</p>}
          </fieldset>
        )}

        {asksRate(form, products) && (
          <fieldset id="manual-iva" className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold text-ink-muted">IVA</legend>
            <RateChooser label="IVA" selected={rate} onChoose={(chosenIva) => update({ chosenIva })} />
            {errors.iva_percent && rate === null && <p className="text-sm font-semibold text-alert-ink">{errors.iva_percent}</p>}
          </fieldset>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            id="manual-cost"
            label="Coste proveedor"
            suffix="€/kg"
            numeric
            inputMode="decimal"
            value={form.costInput}
            onValueChange={(costInput) => update({ costInput })}
            error={errors.cost_per_kg}
            hint="Como en la factura, sin IVA ni recargo."
            placeholder="0,00"
          />
          <TextField
            id="manual-total-weight"
            label="Peso total"
            suffix="kg"
            numeric
            inputMode="decimal"
            value={form.totalWeightInput}
            onValueChange={(v) => update({ totalWeightInput: v })}
            error={errors.total_weight_kg}
            placeholder="0,000"
          />
          <TextField
            id="manual-crate-weight"
            label="Peso por caja (opcional)"
            suffix="kg"
            numeric
            inputMode="decimal"
            value={form.crateWeightInput}
            onValueChange={(v) => update({ crateWeightInput: v })}
            error={errors.crate_weight_kg}
            hint={estimatedCrateGrams !== null ? `Si lo dejas vacío: ${formatStockKg(estimatedCrateGrams)} por caja` : undefined}
          />
          <TextField
            id="manual-supplier"
            label="Proveedor (opcional)"
            value={form.supplierName}
            onValueChange={(v) => update({ supplierName: v })}
            error={errors.supplier_name}
            maxLength={120}
          />
        </div>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold text-ink-muted">
            Cajas por tienda (<span className="num">{formatInt(crateTotal)}</span> en total)
          </legend>
          {shops.map((shop) => (
            <div key={shop.id} className="flex flex-col gap-2">
              <span className="font-semibold">{displayShopName(shops, shop.id)}</span>
              <NumberStepper
                label={`Cajas para ${displayShopName(shops, shop.id)}`}
                unit={CRATE_WORDS}
                min={0}
                max={10_000}
                value={form.crates[shop.id]}
                onChange={(n) => setForm((f) => ({ ...f, crates: { ...f.crates, [shop.id]: n } }))}
              />
            </div>
          ))}
          {errors.crates_by_shop && <p className="text-sm font-semibold text-alert-ink">{errors.crates_by_shop}</p>}
        </fieldset>

        <PricingFields
          idPrefix="manual"
          state={form.pricing}
          // The blur of an untouched field is not a price of his.
          onChange={(pricing) => update({ pricing, priced: form.priced || pricing.priceInput !== form.pricing.priceInput || pricing.markupInput !== form.pricing.markupInput })}
          isPromo={form.isPromo}
          onPromoChange={(isPromo) => update({ isPromo, priced: true })}
          disabled={create.pending}
          showIssues={false}
        />
        {errors.pricing && <p className="text-sm font-semibold text-alert-ink">{errors.pricing}</p>}
      </form>
    </Modal>
  );
}
