// Nuez pelada: shelled halves only, big and plain, so it is never mistaken for
// the walnuts still in their shell.
import { INK } from "../lib/inks.mjs";
import { walnutHalf } from "../lib/pantry.mjs";
import { ink } from "../lib/print.mjs";
import { oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    const halves = [[468, 132, -28, 1.06], [700, 112, 36, 1.02], [612, 298, -8, 1.34], [760, 470, -44, 1.0], [506, 456, 62, 0.94]];
    return halves.map(([x, y, rot, s], i) => ink(smooth(oval(x + 12, y + 18, 104 * s, 86 * s, { count: 12, rot, r })), INK.key, 'opacity="0.34"') + walnutHalf(r, `half${i}`, [x, y], rot, s)).join("");
  },
};

export default art;
