// Garbanzo: the beaked, wrinkled chickpea, heaped in the mouth of its sack.
import { INK } from "../lib/inks.mjs";
import { roll, weave } from "../lib/pantry.mjs";
import { ink } from "../lib/print.mjs";
import { chickpea } from "../lib/pulses.mjs";
import { smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.bosque,
  draw(r) {
    const sack = smooth([[398, 312, 1], [520, 292], [660, 312], [780, 298], [850, 262, 1], [880, 660, 1], [452, 660, 1], [420, 560], [446, 470], [406, 392]]);
    const heap = [
      [556, 66, -20], [640, 56, 34], [722, 84, -46], [488, 118, 50], [580, 134, 8], [672, 128, -30], [764, 148, 22], [440, 188, -8], [530, 196, -52], [622, 194, 28], [712, 202, 60], [802, 214, -18],
      [478, 258, 30], [572, 262, -12], [664, 260, -40], [752, 270, 14], [820, 290, 46],
    ];
    return [
      ...heap.map(([x, y, rot], i) => chickpea(r, `heap${i}`, [x, y], rot, 1.04)),
      ink(sack, INK.cuero),
      weave(r, "sacking", sack, [380, 250, 890, 660], INK.siena),
      roll(r, [[390, 318], [462, 290], [546, 312], [640, 326], [724, 300], [794, 310], [854, 262]], 56, INK.canela, INK.siena),
      chickpea(r, "s1", [520, 438], -34, 1.1),
      chickpea(r, "s2", [650, 470], 24, 1.16),
      chickpea(r, "s3", [762, 428], -8, 1.04),
    ].join("");
  },
};

export default art;
