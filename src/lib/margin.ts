/**
 * The one definition of margin %, for every screen and the closing message: the margin of the
 * lines with a known cost over what those lines took. Lines without a cost are in neither part.
 * The margin is Σ (price − cost) × grams, unrounded; the takings are the lines' cents. Nothing
 * is rounded until the figure is printed, once, with the caller's decimals. Client-safe.
 */

export interface MarginBase {
  /** Σ (price − cost) × grams / 1000 over the costed lines, in euros, unrounded. */
  margin: number;
  /** What those lines took, in cents. */
  takingsCents: number;
}

/** The margin in ten-millionths of a euro: grams × (2-decimal price − 4-decimal cost) is exact there. */
const units = (margin: number) => Math.round(margin * 1e7);

export function addMarginBases(bases: readonly MarginBase[]): MarginBase {
  return {
    margin: bases.reduce((acc, b) => acc + units(b.margin), 0) / 1e7,
    takingsCents: bases.reduce((acc, b) => acc + b.takingsCents, 0),
  };
}

/** Unrounded. null when nothing with a cost was sold: there is no base, so there is no percentage. */
export function marginPercent({ margin, takingsCents }: MarginBase): number | null {
  // € ÷ cents, as a percentage: (units / 1e7) / (cents / 100) × 100.
  return takingsCents > 0 ? units(margin) / (takingsCents * 1_000) : null;
}
