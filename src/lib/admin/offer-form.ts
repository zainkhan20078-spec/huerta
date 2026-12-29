import type { IvaRate } from "@/lib/contracts";
import { formatEur, formatPercent, offerTotal, roundHalfUp, toCents, trueCost, type Offer } from "@/lib/money";
import { scaleOffer, UNSCALABLE } from "@/lib/offer-text";

/** The words under "Oferta": what it saves, what the tablet and a shop's own scale charge, and what is wrong with it. Pure. */

export interface OfferCase extends Offer {
  /** € for one unit. */
  unitPrice: number;
  /** What a unit cost as printed, without IVA and recargo; null = not known. */
  cost: number | null;
  iva: IvaRate | null;
}

export interface OfferWords {
  /** Why it cannot be saved. */
  error: string | null;
  saves: string | null;
  tablet: string | null;
  scale: string | null;
  underCost: string | null;
}

const none = (error: string): OfferWords => ({ error, saves: null, tablet: null, scale: null, underCost: null });
const eur = (value: number) => formatEur(value).replace("\u00a0", " ");

export function offerWords({ units, price, unitPrice, cost, iva }: OfferCase): OfferWords {
  const single = offerTotal(units, unitPrice, null);
  if (!(price > 0)) return none("Escribe el precio de la oferta.");
  if (toCents(price) > toCents(single)) return none(`La oferta sale más cara: ${units} sueltas cuestan ${eur(single)}.`);
  if (toCents(price) === toCents(single)) return none(`Así no hay oferta: ${units} sueltas ya cuestan ${eur(single)}.`);
  const spent = cost !== null && iva !== null && cost > 0 ? trueCost(cost, iva) * units : null;
  const margin = spent === null ? "" : ` Margen con la oferta: ${formatPercent(roundHalfUp((price / spent - 1) * 100, 2))}.`;
  const scale = scaleOffer(units, price);
  const tabletText = `En la tablet: ${units} uds ${eur(price)}, ${units + 1} uds ${eur(offerTotal(units + 1, unitPrice, { units, price }))}.`;
  let onScale = UNSCALABLE;
  if (scale !== null) {
    const from = `En la balanza: desde ${units} uds, a ${eur(scale.perCents / 100)} cada una.`;
    onScale = scale.shortCents === 0 ? `${from} ${units + 1} uds ${eur((scale.perCents * (units + 1)) / 100)}.` : `${from} No es exacto: ${units} salen a ${eur((scale.perCents * units) / 100)}.`;
  }
  return {
    error: null,
    saves: `Sueltas cuestan ${eur(single)}: el cliente ahorra ${eur((toCents(single) - toCents(price)) / 100)}.${margin}`,
    tablet: tabletText,
    scale: onScale,
    underCost: spent !== null && price < spent ? `Con la oferta vendes por debajo del coste (${eur(roundHalfUp(spent, 2))}).` : null,
  };
}
