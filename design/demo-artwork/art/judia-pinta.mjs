// Judía pinta: cream beans freckled red, heaped in a terracotta cazuela. Each bean has its
// own dark edge, so the heap reads as beans rather than one speckled mass.
import { INK } from "../lib/inks.mjs";
import { clayDish } from "../lib/pantry.mjs";
import { kidney } from "../lib/pulses.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    const pinta = { skin: INK.rosa, lit: INK.cream, scar: INK.canela, speckle: INK.carmin, freckles: [22, 12], edge: INK.nogal };
    const dish = clayDish(r, 590, 262, 216, 122);
    const heap = [
      [514, 204, -24], [628, 184, 16], [724, 226, -40],
      [478, 280, 40], [588, 262, -6], [690, 300, 34],
      [556, 334, 12], [650, 340, -28],
    ];
    const spilled = [[548, 462, -14], [660, 492, 34], [756, 440, -40]];
    return [
      dish.back,
      ...heap.map(([x, y, rot], i) => kidney(r, `pinta${i}`, [x, y], rot, 0.86, pinta)),
      dish.front,
      ...spilled.map(([x, y, rot], i) => kidney(r, `loose${i}`, [x, y], rot, 0.94, pinta)),
    ].join("");
  },
};

export default art;
