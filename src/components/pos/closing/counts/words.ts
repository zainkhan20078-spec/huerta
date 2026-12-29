/** Figures as this step says them: short, and only ever the person's own. */

const FRACTIONS = ["", "¼", "½", "¾"] as const;
const short = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });

/** "5½", "¾": what the "Más" key shows. */
export const formatQuarters = (quarters: number): string => `${Math.floor(quarters / 4) || ""}${FRACTIONS[quarters % 4]}`;

/** "8,350 kg"; `about` for a crate's weight: "15 kg", "0,1 kg". */
export function formatKg(grams: number, about = false): string {
  return about ? `${short.format(grams / 1000)} kg` : `${(grams / 1000).toFixed(3).replace(".", ",")} kg`;
}
