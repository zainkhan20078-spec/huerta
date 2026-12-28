// Berenjena: glossy, deep purple and heavy-bottomed under a spiny green cap, with one split to
// show the spongy cream flesh and its arcs of small seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, glint, place, smooth } from "../lib/shapes.mjs";
import { lifted, mixed, pip, plated } from "../veg-lib.mjs";

// stalk end up; a slim neck into a full round foot
const BODY = [
  [-2, -188], [46, -176], [66, -128], [72, -66], [96, 4], [122, 72], [116, 140], [68, 186], [0, 198], [-68, 186],
  [-116, 138], [-122, 70], [-94, 2], [-68, -68], [-62, -130], [-46, -176],
];

const art = {
  ground: INK.oro,
  draw(r) {
    return [
      aubergine(r, "back", [712, 224], -16, 0.9),
      aubergine(r, "front", [500, 196], 44, 1.04),
      half(r, [652, 446], 66, 0.86),
    ].join("");
  },
};

export default art;

function cap(r, P) {
  const sepals = smooth(
    P([
      [-60, -150], [-76, -106, 1], [-44, -136], [-30, -84, 1], [-12, -138], [6, -96, 1], [22, -140], [50, -92, 1], [48, -148], [84, -120, 1], [60, -166],
      [34, -194], [0, -204], [-36, -194],
    ]),
  );
  let prickles = "";
  for (const [x, y] of [[-40, -170], [-14, -152], [24, -166], [40, -138], [2, -184]]) prickles += smooth(P([[x - 4, y], [x, y - 9, 1], [x + 4, y], [x, y + 5]]));
  return [
    ink(sepals, INK.olivo),
    inside("cap-shade", sepals, ink(smooth(P([[10, -210], [110, -190], [100, -80], [6, -80], [26, -150]])), INK.verde)),
    ink(brush(P([[0, -190], [-2, -220], [14, -246], [44, -256]]).map((p) => [p[0], p[1]]), [38, 24], 24), INK.olivo),
    ink(brush(P([[-10, -192], [-12, -218], [4, -242], [34, -254]]).map((p) => [p[0], p[1]]), [10, 6], 24), INK.lima),
    ink(prickles, INK.brote),
  ].join("");
}

function aubergine(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  return [
    plated(
      `aubergine-${id}`,
      smooth(P(BODY)),
      INK.key,
      ink(smooth(P(lifted(BODY, 0.9, 0.95, -10, -8))), INK.ciruela) +
        mixed(smooth(P([[-44, -130], [-70, -40], [-96, 40], [-96, 118], [-60, 164], [-24, 140], [-44, 70], [-44, -10], [-26, -90]])), INK.ciruela, INK.violeta, 0.7) +
        ink(glint(r, at[0], at[1], 120 * scale, 190 * scale, { from: 152, to: 226, at: 0.68, band: 0.07, count: 46, size: 5.2, rot }), INK.lila) +
        ink(brush(P([[64, 20], [86, 90], [64, 148]]), (t) => 13 * Math.sin(Math.PI * t), 24), INK.violeta, 'opacity="0.75"'),
    ),
    cap(r, P),
  ].join("");
}

function half(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const face = (f) => smooth(P(lifted(BODY, f, f * 0.97 + 0.02)));
  let seeds = "";
  // two curving rows of seeds in the fuller end
  for (const side of [-1, 1]) {
    for (let i = 0; i < 11; i++) {
      const y = -24 + i * 17;
      const x = side * (24 + 46 * Math.sin((i / 11) * Math.PI * 0.86) + (r() - 0.5) * 9);
      const [[sx, sy]] = P([[x, y]]);
      seeds += pip(sx, sy, 6.4 * scale, 5 * scale, rot + side * i * 12);
      const [[tx, ty]] = P([[x * 0.6 + (r() - 0.5) * 12, y + 8]]);
      if (i % 2) seeds += pip(tx, ty, 4.8 * scale, 4 * scale, rot);
    }
  }
  return [
    ink(smooth(place(BODY, [at[0] + 12, at[1] + 20], rot, scale)), INK.key),
    ink(smooth(P(BODY)), INK.ciruela),
    ink(face(0.91), INK.brote),
    ink(face(0.83), INK.cream),
    ink(brush(P([[0, -150], [2, -40], [0, 70]]), (t) => 30 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.05)), 30), INK.paper),
    ink(seeds, INK.cuero),
    cap(r, P),
  ].join("");
}
