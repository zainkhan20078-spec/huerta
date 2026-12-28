// Chirimoya: a soft green heart plated in overlapping scales; inside, white custard set
// with big black glossy seeds.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots } from "../lib/shapes.mjs";
import { drop, frame, mould, pip, shrink, stroke, swell } from "../lib/fruit.mjs";

const BODY = [
  [0, -136], [34, -168], [104, -160], [154, -104], [166, -30], [142, 52], [96, 122], [42, 170], [0, 186], [-42, 170],
  [-96, 122], [-142, 52], [-166, -30], [-154, -104], [-104, -160], [-34, -168],
];

const art = {
  ground: INK.siena,
  draw(r) {
    return [
      foliage([[572, 76], [486, 14], [384, 10], [290, 84]], pointed(70, 0.8), { side: -1, width: 6 }),
      foliage([[602, 72], [680, -2], [772, -24], [874, 8]], pointed(64, 0.8), { side: 1, width: 6 }),
      whole(r, [566, 236], -14),
      stroke([[558, 108], [552, 74], [574, 46]], [28, 20], INK.olivo),
      half(r, [696, 438], 20),
    ].join("");
  },
};

export default art;

function whole(r, at, rot) {
  const P = frame(at, rot, 1.04);
  // rows of scales, each a rounded tongue hanging from the row above
  let edges = "";
  let lights = "";
  for (let row = -3; row <= 3; row++) {
    for (let col = -4; col <= 4; col++) {
      const x = (col + (Math.abs(row) % 2) * 0.5) * 62 + (r() - 0.5) * 9;
      const y = row * 50 - 12 + Math.abs(col) * 4 + (r() - 0.5) * 8;
      if ((x / 180) ** 2 + (y / 196) ** 2 > 1.08) continue;
      const w = 33 * (1 - (x / 340) ** 2);
      edges += swell(P([[x - w * 0.9, y + 2], [x - w * 0.56, y + 22], [x, y + 30], [x + w * 0.56, y + 22], [x + w * 0.9, y + 2]]), 7);
      lights += swell(P([[x - w * 0.64, y - 4], [x - w * 0.4, y + 14], [x, y + 20], [x + w * 0.3, y + 15]]), 5);
    }
  }
  return mould("chirimoya", BODY, { at, rot, scale: 1.04, shade: INK.aceite, lit: INK.lima, f: 0.93 }, [
    ink(lights, INK.brote),
    ink(edges, INK.olivo, 'opacity="0.8"'),
    ink(dots(r, 80, [at[0] - 180, at[1] - 190, at[0] + 180, at[1] + 190], [1.6, 3]), INK.aceite),
  ].join(""));
}

function half(r, at, rot) {
  const P = frame(at, rot, 0.84);
  let seeds = "";
  let shine = "";
  for (const [x, y, a] of [[-78, -70, -38], [-92, 6, -8], [-58, 74, 30], [78, -70, 38], [92, 8, 8], [56, 76, -30], [-36, -28, -22], [40, -24, 22], [0, 112, 0]]) {
    const [px, py] = P.point(x, y);
    seeds += pip(px, py, 48, 27, a + rot);
    shine += swell([[px - 6, py - 12], [px - 9, py - 2], [px - 7, py + 8]], 4);
  }
  return [
    drop(BODY, at, rot, 0.84, INK.nogal, 13, 20),
    ink(P.d(BODY), INK.aceite),
    ink(P.d(shrink(BODY, 0.95, 0.95)), INK.lima),
    ink(P.d(shrink(BODY, 0.89, 0.89)), INK.cream),
    ink(P.d(shrink(BODY, 0.7, 0.72)), INK.paper),
    ink(brush(P([[0, -118], [-3, -20], [2, 70]]), [20, 6]), INK.cream),
    ink([-60, -20, 24, 62].map((y, i) => swell(P([[0, y], [(i % 2 ? 1 : -1) * 28, y + 12], [(i % 2 ? 1 : -1) * 52, y + 4]]), 4)).join(""), INK.cream),
    ink(seeds, INK.key),
    ink(shine, INK.canela),
    stroke(P([[0, -136], [0, -116], [0, -100]]), [20, 10], INK.olivo),
  ].join("");
}
