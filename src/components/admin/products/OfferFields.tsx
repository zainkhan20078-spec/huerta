"use client";

import { NumberStepper } from "@/components/ui/NumberStepper";
import { TextField } from "@/components/ui/TextField";
import { offerWords } from "@/lib/admin/offer-form";
import { useFeature } from "@/lib/features/client";
import type { IvaRate } from "@/lib/contracts";
import { formatPriceNumber, parseDecimalInput, toCents, type Offer } from "@/lib/money";

/** The offer as typed: an empty price is no offer. */
export interface OfferInput {
  units: number;
  price: string;
}

export const offerInput = (offer: Offer | null): OfferInput => (offer ? { units: offer.units, price: formatPriceNumber(offer.price) } : { units: 2, price: "" });

/** null = no offer; undefined = something is typed that is no price. */
export function offerFrom({ units, price }: OfferInput): Offer | null | undefined {
  if (price.trim() === "") return null;
  const value = parseDecimalInput(price);
  return value === null || !(value > 0) || toCents(value) / 100 !== value ? undefined : { units, price: value };
}

/** Why it cannot be saved with this price of a unit; null = it can (no offer is fine). */
export function offerProblem(input: OfferInput, unitPrice: number | null): string | null {
  const offer = offerFrom(input);
  if (offer === undefined) return "Escribe el precio de la oferta en euros.";
  if (offer === null || unitPrice === null || !(unitPrice > 0)) return null;
  return offerWords({ ...offer, unitPrice, cost: null, iva: null }).error;
}

export interface OfferFieldsProps {
  idPrefix: string;
  value: OfferInput;
  onChange: (next: OfferInput) => void;
  /** € for one unit; null while there is none. */
  unitPrice: number | null;
  /** What a unit cost as printed; null = not known. */
  cost: number | null;
  iva: IvaRate | null;
  disabled?: boolean;
}

/** "Oferta: [2] unidades por [2,80] €", with what it saves and what the tablet and a shop's scale then charge. */
export function OfferFields({ idPrefix, value, onChange, unitPrice, cost, iva, disabled }: OfferFieldsProps) {
  const onScales = useFeature("scale_price_list");
  const offer = offerFrom(value);
  const words = offer && unitPrice !== null && unitPrice > 0 ? offerWords({ ...offer, unitPrice, cost, iva }) : null;
  const error = offerProblem(value, unitPrice);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-semibold text-ink-muted">Oferta</legend>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <NumberStepper label="Unidades de la oferta" value={value.units} min={2} max={100} disabled={disabled} unit="uds" onChange={(units) => onChange({ ...value, units })} />
        <span className="font-semibold">por</span>
        <TextField id={`${idPrefix}-offer`} label="Precio de la oferta" numeric inputMode="decimal" suffix="€" placeholder="Sin oferta" disabled={disabled} value={value.price} onValueChange={(price) => onChange({ ...value, price })} className="w-40" />
      </div>
      <div className="num text-ink-muted" role="status">
        {error !== null ? (
          <p className="font-semibold text-alert-ink">{error}</p>
        ) : (
          words && (
            <>
              <p>{words.saves}</p>
              <p>{words.tablet}</p>
              {onScales && <p>{words.scale}</p>}
              {words.underCost && <p className="font-semibold text-warn-ink">{words.underCost}</p>}
            </>
          )
        )}
      </div>
      {value.price !== "" && (
        <button type="button" disabled={disabled} onClick={() => onChange({ ...value, price: "" })} className="min-h-16 self-start font-semibold text-ink underline underline-offset-4">
          Quitar oferta
        </button>
      )}
    </fieldset>
  );
}
