// Pera Rocha, the Portuguese pear: broad and oval with only a slight waist, yellow-
// green all freckled with rust and a russet cap at each end. Stood beside a half cut
// from stalk to eye.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth, star } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, pip, shrink, stroke } from "../lib/fruit.mjs";

const BODY = [
  [0, -302], [38, -294], [62, -268], [72, -230], [82, -196], [108, -156], [130, -102], [128, -50], [98, -12], [48, 8],
  [2, 2], [-46, 8], [-96, -8], [-128, -46], [-134, -100], [-114, -154], [-84, -194], [-72, -228], [-66, -266], [-40, -294],
];

const art = {
  ground: INK.ciruela,
  draw(r) {
    return [
      foliage([[562, 66], [646, 6], [746, 6], [836, 80]], pointed(62, 0.8), { side: 1, width: 5 }),
      whole(r, [538, 388], -7, 1.05),
      half(r, [706, 524], 15, 0.84),
    ].join("");
  },
};

export default art;

function whole(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const [ex, ey] = P.point(4, -8);
  const [tx, ty] = P.point(0, -298);
  const mid = P.point(0, -150);
  const box = [mid[0] - 190, mid[1] - 200, mid[0] + 190, mid[1] + 200];
  const near = (x, y, px, py, reach) => Math.max(0, 1 - Math.hypot(x - px, y - py) / reach);

  return [
    mould("rocha", BODY, { at, rot, scale, shade: INK.aceite, lit: INK.pera, f: 0.93 }, [
      // rust round the stalk and round the eye
      ink(P.d(oval(2, -10, 70, 42, { count: 19, jitter: 0.34, r })), INK.cuero),
      ink(P.d(oval(0, -296, 52, 34, { count: 17, jitter: 0.34, r })), INK.cuero),
      ink(dots(r, 340, box, [2, 4.4], (x, y) => Math.pow(Math.max(near(x, y, ex, ey, 128), near(x, y, tx, ty, 104)), 0.8)), INK.cuero),
      ink(dots(r, 200, box, [1.6, 3.2]), INK.siena),
      ink(dots(r, 90, box, [1.6, 2.6]), INK.brote),
      ink(glint(r, mid[0], mid[1] + 20, 124, 128, { from: 176, to: 250, at: 0.74, count: 44 }), INK.paja),
    ].join("")),
    stroke(P([[0, -298], [2, -334], [22, -356]]), [18, 13], INK.nogal),
    ink(smooth(star(ex, ey, 5, 17, 8, rot - 90, r)), INK.siena),
    ink(disc(r, ...P.point(22, -356), 9, 8), INK.siena),
  ].join("");
}

/** Cut from stalk to eye: cream flesh, the narrow core and its two pips. */
function half(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const face = shrink(BODY, 0.9, 0.94).map(([x, y, c]) => [x, y - 8, c]);
  return [
    drop(BODY, at, rot, scale, INK.aceite, 12, 16),
    ink(P.d(BODY), INK.pera),
    ink(P.d(face), INK.cream),
    ink(brush(P([[0, -292], [4, -206], [0, -140]]), [8, 5]) + brush(P([[0, -48], [-2, -24], [0, -6]]), [5, 8]), INK.arcilla),
    ink(P.d([[0, -158, 1], [34, -126], [46, -90], [30, -54], [0, -40, 1], [-30, -54], [-46, -90], [-34, -126]]), INK.brote),
    ink(pip(...P.point(-15, -94), 44 * scale, 22 * scale, rot - 10) + pip(...P.point(17, -94), 44 * scale, 22 * scale, rot + 10), INK.nogal),
    stroke(P([[0, -296], [2, -332], [22, -354]]), [17, 12], INK.nogal),
    ink(disc(r, ...P.point(2, -4), 13 * scale, 10 * scale), INK.siena),
  ].join("");
}
