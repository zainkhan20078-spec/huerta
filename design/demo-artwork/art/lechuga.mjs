// Lechuga romana: a tall tight head lying on the slant, long dark leaves with
// smooth rounded tips folded round a pale heart, and its small cut butt.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, leaf, oval, place, smooth, veins } from "../lib/shapes.mjs";

const BUTT = [698, 566];
const SIZE = 1.14;

const art = {
  ground: INK.ladrillo,
  draw(r) {
    // Drawn upright about the butt, then tipped over to the left.
    // [tip x, tip y, bow, half width, blade, shade, rib]
    const leaves = [
      [-104, -486, -112, 66, INK.bosque, INK.umbria, INK.olivo],
      [110, -500, 108, 66, INK.bosque, INK.umbria, INK.olivo],
      [-48, -548, -92, 78, INK.verde, INK.bosque, INK.lima],
      [58, -556, 86, 76, INK.verde, INK.bosque, INK.lima],
      [2, -566, -4, 80, INK.hoja, INK.verde, INK.lima],
      [-70, -430, -86, 62, INK.hoja, INK.verde, INK.brote],
      [74, -440, 84, 60, INK.hoja, INK.verde, INK.brote],
      [-14, -452, -44, 70, INK.lima, INK.oliva, INK.brote],
      [24, -360, 36, 48, INK.brote, INK.lima, INK.paper],
    ];
    const tip = (pts) => place(pts, BUTT, -22, SIZE);
    return [
      ...leaves.map(([tx, ty, bow, width, fill, shade, rib], i) => {
        const midrib = tip([[0, -12], [bow * 0.72, ty * 0.34], [bow * 0.9 + tx * 0.2, ty * 0.68], [tx, ty]]);
        // narrow at the foot, widest near a rounded top
        const half = (t) => width * SIZE * Math.min(1, 0.2 + t * 1.3) * Math.pow(Math.max(0, 1 - Math.pow(Math.max(0, (t - 0.64) / 0.36), 2)), 0.5);
        const blade = leaf(midrib, half, { steps: 100, wave: 3, waves: 6, phase: i });
        return [
          ink(blade.d, fill),
          ink(blade.halfD(1), shade),
          ink(veins(blade, half, { from: 0.3, to: 0.8, count: 4, width: 5, angle: 30, reach: 0.62, curve: 0.6 }), rib, 'opacity="0.65"'),
          ink(brush(midrib.slice(0, 3), [17, 3]), i > 6 ? INK.paper : INK.brote),
        ].join("");
      }),
      // the butt, cut across
      ink(smooth(tip([[-50, -52], [0, -62], [50, -50], [40, 2], [0, 14], [-40, 2]])), INK.brote),
      ink(smooth(oval(...tip([[0, 4]])[0], 42, 17, { count: 9, rot: -22, r })), INK.cream),
      ink(smooth(oval(...tip([[0, 4]])[0], 16, 6, { count: 7, rot: -22, jitter: 0.2, r })), INK.cuero),
    ].join("");
  },
};

export default art;
