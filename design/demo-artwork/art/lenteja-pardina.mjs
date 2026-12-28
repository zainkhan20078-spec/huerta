// Lenteja pardina: tiny flat brown lenses, a wooden scoop heaped with them.
import { INK } from "../lib/inks.mjs";
import { woodScoop } from "../lib/pantry.mjs";
import { lentil } from "../lib/pulses.mjs";

const art = {
  ground: INK.salvia,
  draw(r) {
    const scoop = woodScoop(r, 572, 256, 1.2);
    const tones = [[INK.nogal, INK.siena, INK.canela], [INK.nogal, INK.cuero, INK.arcilla], [INK.nogal, INK.nogal, INK.cuero], [INK.siena, INK.ladrillo, INK.coral]];
    // a low mound, packed like shingles: far more of them than of any other pulse, and smaller
    const heap = [];
    for (let row = 0; row < 11; row++) {
      const y = 126 + row * 21;
      const wide = [46, 104, 140, 164, 180, 186, 180, 168, 146, 112, 64][row];
      for (let x = -wide; x <= wide; x += 34) heap.push([560 + x + (row % 2) * 17 + (r() - 0.5) * 14, y + (r() - 0.5) * 9]);
    }
    const spilled = [[470, 420], [516, 472], [562, 438], [598, 500], [636, 454], [676, 514], [704, 440], [742, 488], [778, 434], [642, 408], [392, 212], [368, 262], [780, 532], [560, 536], [730, 556]];
    return [
      scoop.back,
      ...heap.map(([x, y], i) => lentil(r, `h${i}`, [x, y], (r() - 0.5) * 70, 0.64, tones[[0, 1, 0, 1, 2, 0, 1, 3][i % 8]], 0.64)),
      scoop.front,
      ...spilled.map(([x, y], i) => lentil(r, `s${i}`, [x, y], (r() - 0.5) * 80, 0.74, tones[i % 3 === 1 ? 1 : 0], 0.66)),
    ].join("");
  },
};

export default art;
