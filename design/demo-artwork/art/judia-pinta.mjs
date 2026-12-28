// Judía pinta: cream beans freckled red, heaped in a terracotta cazuela.
import { INK } from "../lib/inks.mjs";
import { clayDish } from "../lib/pantry.mjs";
import { kidney } from "../lib/pulses.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    const pinta = { skin: INK.rosa, lit: INK.cream, scar: INK.canela, speckle: INK.carmin };
    const dish = clayDish(r, 590, 262, 214, 118);
    const heap = [
      [522, 190, -20], [606, 174, 26], [686, 196, -36],
      [470, 236, 34], [556, 226, 4], [640, 232, -18], [722, 244, 40],
      [498, 286, -8], [590, 278, 48], [676, 284, 6],
      [540, 318, 22], [636, 322, -30],
    ];
    const spilled = [[546, 456, -14], [648, 486, 30], [748, 446, -42], [716, 528, 8]];
    return [
      dish.back,
      ...heap.map(([x, y, rot], i) => kidney(r, `pinta${i}`, [x, y], rot, 0.9, pinta)),
      dish.front,
      ...spilled.map(([x, y, rot], i) => kidney(r, `loose${i}`, [x, y], rot, 0.96, pinta)),
    ].join("");
  },
};

export default art;
