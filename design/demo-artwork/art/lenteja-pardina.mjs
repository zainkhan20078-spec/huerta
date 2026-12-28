// Lenteja pardina: tiny flat brown lenses, a wooden scoop full of them.
import { INK } from "../lib/inks.mjs";
import { woodScoop } from "../lib/pantry.mjs";
import { lentil } from "../lib/pulses.mjs";

const art = {
  ground: INK.cielo,
  draw(r) {
    const scoop = woodScoop(r, 570, 260, 1.18);
    const tones = [[INK.siena, INK.cuero, INK.paja], [INK.nogal, INK.siena, INK.arcilla], [INK.nogal, INK.ladrillo, INK.coral]];
    const heap = [];
    // a heaped mound, rows packed like shingles
    for (let row = 0; row < 7; row++) {
      const y = 132 + row * 32;
      const wide = [72, 136, 176, 194, 186, 156, 100][row];
      for (let x = -wide; x <= wide; x += 50) heap.push([560 + x + (row % 2) * 24 + (r() - 0.5) * 18, y + (r() - 0.5) * 14]);
    }
    const spilled = [[452, 446], [506, 494], [578, 462], [640, 512], [696, 470], [748, 520], [388, 208], [352, 278], [786, 424], [600, 408]];
    return [
      scoop.back,
      ...heap.map(([x, y], i) => lentil(r, `h${i}`, [x, y], (r() - 0.5) * 120, 0.96, tones[i % 7 === 3 ? 2 : i % 2])),
      scoop.front,
      ...spilled.map(([x, y], i) => lentil(r, `s${i}`, [x, y], (r() - 0.5) * 100, 1.14, tones[i % 3 === 1 ? 1 : 0])),
    ].join("");
  },
};

export default art;
