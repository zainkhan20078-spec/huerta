// Espinaca: many small spoon-shaped leaves on thin stalks, joined at a rose-pink
// root crown, as the winter bunches are sold.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, leaf, oval, smooth, veins } from "../lib/shapes.mjs";

const CROWN = [648, 560];

const art = {
  ground: INK.coral,
  draw(r) {
    // [leaf base, leaf tip, lean, half width, ink, shade]
    const leaves = [
      [[552, 232], [458, 2], -18, 94, INK.verde, INK.bosque],
      [[668, 218], [690, -30], 14, 90, INK.bosque, INK.umbria],
      [[718, 308], [852, 110], 16, 92, INK.verde, INK.bosque],
      [[516, 352], [276, 188], -24, 104, INK.hoja, INK.verde],
      [[626, 358], [584, 96], -16, 106, INK.hoja, INK.verde],
      [[720, 440], [866, 306], 18, 84, INK.hoja, INK.verde],
      [[540, 450], [346, 388], -30, 84, INK.verde, INK.bosque],
      [[660, 446], [718, 214], 22, 94, INK.hoja, INK.verde],
    ];
    return [
      ...leaves.map((l) => sprig(...l)),
      // the crown and its stub of root
      ink(brush([[CROWN[0] - 2, CROWN[1] - 10], [CROWN[0] + 6, CROWN[1] + 24], [CROWN[0] - 2, CROWN[1] + 62]], [30, 4]), INK.rosa),
      ink(smooth(oval(CROWN[0], CROWN[1] - 4, 27, 17, { count: 8, jitter: 0.18, r })), INK.coral),
      ink(brush([[CROWN[0] + 6, CROWN[1] + 24], [CROWN[0] + 34, CROWN[1] + 46]], [5, 1]) + brush([[CROWN[0] + 2, CROWN[1] + 38], [CROWN[0] - 26, CROWN[1] + 56]], [4, 1]), INK.paper),
    ].join("");
  },
};

export default art;

function sprig(base, tip, lean, width, fill, shade) {
  const [dx, dy] = [tip[0] - base[0], tip[1] - base[1]];
  const len = Math.hypot(dx, dy);
  const bow = [(-dy / len) * lean, (dx / len) * lean];
  const midrib = [base, [base[0] + dx * 0.5 + bow[0], base[1] + dy * 0.5 + bow[1]], tip];
  // broad low down, rounded at the end: a spoon with two small ears at the base
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t * 0.94 + 0.03, 0.7))), 0.7) * (t < 0.06 ? 0.55 : 1);
  const blade = leaf(midrib, half, { steps: 60, wave: 4, waves: 3.5 });
  const stem = [[CROWN[0], CROWN[1] - 10], [(CROWN[0] + base[0]) / 2 + bow[0] * 1.4, (CROWN[1] + base[1]) / 2 + bow[1]], [base[0] + dx * 0.12, base[1] + dy * 0.12]];
  return [
    ink(brush(stem, [17, 11]), INK.brote),
    ink(blade.d, fill),
    ink(blade.halfD(1), shade),
    ink(brush([base, midrib[1], [base[0] + dx * 0.9, base[1] + dy * 0.9]], [13, 1.5]), INK.brote),
    ink(veins(blade, half, { from: 0.14, to: 0.72, count: 4, width: 5, angle: 42, reach: 0.64 }), INK.brote, 'opacity="0.75"'),
  ].join("");
}
