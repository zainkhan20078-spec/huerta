import { formatInt, formatPriceNumber, toCents, type Offer } from "@/lib/money";

/**
 * An offer "N units for P" as a shop's own scale takes it: a price per unit from N units on. Pure.
 * How a given scale applies it has not been tried on any scale.
 */

export interface ScaleOffer {
  units: number;
  /** Per unit, from `units` on, rounded down so that nobody pays more than the sign says. */
  perCents: number;
  /** What `units` come to on the scale, less than or equal to the sign. */
  shortCents: number;
}

/** null: under one cent a unit, which no scale takes. */
export function scaleOffer(units: number, price: number): ScaleOffer | null {
  const perCents = Math.floor(toCents(price) / units);
  return perCents > 0 ? { units, perCents, shortCents: toCents(price) - perCents * units } : null;
}

const eur = (cents: number) => `${formatPriceNumber(cents / 100)} €`;

export const UNSCALABLE = "Esta oferta no se puede poner en la balanza: pon solo el precio de una unidad.";

/** "2 uds salen a 2,80 €, como el cartel. 3 uds, 4,20 €." */
export function scaleOfferSentence({ units, perCents, shortCents }: ScaleOffer): string {
  const atOffer = `${formatInt(units)} uds salen a ${eur(perCents * units)}`;
  const onemore = `${formatInt(units + 1)} uds, ${eur(perCents * (units + 1))}.`;
  if (shortCents === 0) return `${atOffer}, como el cartel. ${onemore}`;
  const less = shortCents === 1 ? "un céntimo" : `${formatInt(shortCents)} céntimos`;
  return `No es exacto: ${atOffer}, ${less} menos que el cartel. ${onemore}`;
}

/** Where scale and tablet differ for one unit more than the offer: the tablet charges groups and then single units. */
export function scaleAgainstTill(unit: number, units: number, price: number): string | null {
  const offer = scaleOffer(units, price);
  if (offer === null) return null;
  const n = units + 1;
  const scale = offer.perCents * n;
  const till = toCents(price) + toCents(unit);
  return scale === till ? null : `${formatInt(n)} uds son ${eur(scale)} en la balanza y ${eur(till)} en la tablet`;
}

/* The tablet's own words. It charges whole groups at the offer and the rest one by one. */

/** "2 por 2,80 €": on the tile and on the line. */
export function offerSign({ units, price }: Offer): string {
  return `${formatInt(units)} por ${eur(toCents(price))}`;
}

/** Under a unit line: what the amount is made of. "2 por 2,80 € + 1 a 1,50 €" */
export function lineOfferText(units: number, unitPrice: number, offer: Offer | null): string {
  const single = eur(toCents(unitPrice));
  if (offer === null || units < offer.units) return `a ${single}/ud`;
  const rest = units % offer.units;
  const grouped = units - rest;
  const group = grouped === offer.units ? offerSign(offer) : `${formatInt(grouped / offer.units)} × (${offerSign(offer)})`;
  return rest === 0 ? group : `${group} + ${formatInt(rest)} a ${single}`;
}
