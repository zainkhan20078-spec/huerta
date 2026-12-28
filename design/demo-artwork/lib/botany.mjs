// Plant parts drawn the same way everywhere, so leaves and stalks match across the set.
import { INK } from "./inks.mjs";
import { ink } from "./print.mjs";
import { brush, leaf, veins } from "./shapes.mjs";

/**
 * A leaf: blade, one half in a second green, midrib and side veins.
 * `half(t, side)` is the half width; `opts` go to the blade and the veins.
 */
export function foliage(midrib, half, { fill = INK.hoja, shade = INK.verde, vein = INK.lima, side = 1, mid = [9, 2], count = 5, width = 5, angle = 44, reach = 0.72, ...shape } = {}) {
  const blade = leaf(midrib, half, shape);
  return [
    ink(blade.d, fill),
    ink(blade.halfD(side), shade),
    ink(brush(midrib, mid), vein),
    ink(veins(blade, half, { count, width, angle, reach }), vein, 'opacity="0.8"'),
  ].join("");
}

/** Half-width profile of a simple pointed leaf; `belly` < 1 puts the widest part nearer the base. */
export const pointed = (width, belly = 0.8) => (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, belly))), 1.05);
