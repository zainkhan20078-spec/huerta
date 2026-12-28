// Aceituna gordal: the fat green olive, in the perforated wooden ladle that lifts
// it out of the brine.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, oval, place, smooth } from "../lib/shapes.mjs";

const OLIVE = [[2, -86], [42, -72], [64, -28], [66, 24], [48, 66], [12, 86], [-24, 80], [-54, 50], [-66, 2], [-52, -50], [-28, -76]];

const art = {
  ground: INK.ciruela,
  draw(r) {
    const ladle = smooth(oval(606, 274, 214, 172, { count: 14, jitter: 0.008, r }));
    let holes = "";
    for (const [x, y] of [[470, 300], [500, 356], [556, 398], [624, 414], [692, 394], [744, 348], [536, 330], [606, 356], [674, 334]]) holes += smooth(oval(x, y, 14, 10, { count: 8, r }));
    return [
      // a sprig from the same tree
      ...[[[470, 92], [420, 40], [350, 30]], [[480, 96], [440, 130], [378, 150]], [[520, 66], [504, 10], [452, -24]]].map((m) => sprig(m)),
      ink(brush([[560, 56], [500, 80], [452, 96]], [12, 6]), INK.nogal),
      ink(brush([[760, 148], [830, 80], [900, 20]], [66, 52]), INK.cuero),
      ink(brush([[770, 136], [838, 74], [896, 26]], [14, 10]), INK.arcilla),
      ink(smooth(oval(622, 300, 214, 172, { count: 14, r })), INK.key, 'opacity="0.35"'),
      ink(ladle, INK.cuero),
      inside("ladle", ladle, ink(smooth(oval(606, 240, 188, 138, { count: 14, r })), INK.nogal)),
      ink(holes, INK.key),
      olive(r, "a", [512, 196], -38, 0.96),
      olive(r, "b", [636, 148], 14, 1.0),
      olive(r, "c", [744, 210], 52, 0.96),
      olive(r, "d", [586, 260], 22, 1.04),
      olive(r, "e", [690, 282], -20, 1.02),
      // the front of the ladle's lip
      ink(brush([[394, 280], [430, 368], [512, 428], [612, 448], [712, 424], [788, 360], [820, 276]], (t) => 14 + 24 * Math.sin(Math.PI * t), 60), INK.cuero),
      ink(brush([[398, 280], [436, 362], [516, 418], [612, 436], [708, 414], [780, 354], [814, 278]], (t) => 10 * Math.sin(Math.PI * t), 60), INK.arcilla),
      olive(r, "f", [482, 482], 66, 0.92),
      olive(r, "g", [736, 500], -54, 0.96),
    ].join("");
  },
};

export default art;

function sprig(midrib) {
  const b = leaf(midrib, (t) => 27 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.85))), 0.85), { steps: 40 });
  return ink(b.d, INK.olivo) + ink(b.halfD(1), INK.salvia) + ink(brush(midrib, [5, 1]), INK.lima);
}

function olive(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(OLIVE));
  return [
    ink(smooth(P(OLIVE.map(([x, y]) => [x + 9, y + 15]))), INK.key, 'opacity="0.34"'),
    ink(body, INK.aceite),
    inside(
      `gordal-${id}`,
      body,
      ink(smooth(P(OLIVE.map(([x, y]) => [x * 0.92 - 8, y * 0.92 - 9]))), INK.oliva) +
        ink(smooth(P(oval(-20, -22, 30, 42, { count: 9, rot: 24, r }))), INK.lima) +
        // the pale pores of a gordal
        ink(dots(r, 26, [at[0] - 70, at[1] - 80, at[0] + 70, at[1] + 80], [2, 3.8]), INK.brote),
    ),
    ink(smooth(oval(...P([[0, -68]])[0], 12 * scale, 9 * scale, { count: 7, rot, r })), INK.nogal),
    ink(smooth(oval(...P([[0, -68]])[0], 6 * scale, 4 * scale, { count: 6, rot, r })), INK.canela),
  ].join("");
}
