// Escarola: a wide, wild rosette seen from above, every leaf torn and curled,
// blanched pale at the heart. Lettuce is a tall head; this is a mop.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, leaf } from "../lib/shapes.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    const [cx, cy] = [586, 252];
    const out = [];
    // rings of leaves: outer and darkest first
    const rings = [
      [13, 0, 300, 44, INK.verde, INK.hoja],
      [11, 16, 238, 42, INK.hoja, INK.olivo],
      [10, 4, 180, 38, INK.lima, INK.oliva],
      [8, 26, 126, 30, INK.brote, INK.lima],
      [6, 8, 76, 22, INK.cream, INK.paja],
    ];
    for (const [count, offset, length, width, fill, shade] of rings) {
      // nothing even about it: no two leaves as long, the heart off centre
      const shift = [(r() - 0.3) * length * 0.12, (r() - 0.7) * length * 0.1];
      for (let i = 0; i < count; i++) {
        const a = ((offset + (i * 360) / count + (r() - 0.5) * 34) * Math.PI) / 180;
        const bend = (r() - 0.5) * 1.3;
        const len = length * (0.68 + r() * 0.5);
        const at = (f, b) => [cx + shift[0] + Math.cos(a + b) * len * f, cy + shift[1] + Math.sin(a + b) * len * f * 0.92];
        const midrib = [at(0.06, 0), at(0.42, bend * 0.2), at(0.74, bend * 0.5), at(1, bend)];
        const half = (t) => width * (0.25 + 1.0 * Math.sin(Math.PI * Math.pow(t, 0.85))) * (t > 0.96 ? 0.4 : 1);
        const blade = leaf(midrib, half, { steps: 120, teeth: width * 0.5, toothCount: 9, wave: width * 0.3, waves: 4, phase: i * 1.7 });
        out.push(ink(blade.d, fill), ink(blade.halfD(r() > 0.5 ? 1 : -1), shade), ink(brush(midrib, [width * 0.2, 1.5]), INK.paper, 'opacity="0.85"'));
      }
    }
    return out.join("");
  },
};

export default art;
