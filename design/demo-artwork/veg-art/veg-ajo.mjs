// Ajo, the purple-streaked garlic of the Spanish plain: a whole head with its cloves bulging
// under the paper, and loose cloves, one still dressed and one peeled.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated } from "../veg-lib.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [head(r, [524, 226]), clove(r, "peeled", [724, 418], 30, 1.06, false), clove(r, "skin", [608, 472], -54, 1.16, true)].join("");
  },
};

export default art;

function head(r, at) {
  const P = (pts) => pts.map(([x, y, c]) => [at[0] + x, at[1] + y, c]);
  const OUTLINE = [
    [-18, -130], [14, -132], [44, -104], [100, -86], [160, -46], [182, 16, 1], [190, 56], [168, 112], [112, 140], [64, 134, 1],
    [30, 150], [-30, 150], [-66, 134, 1], [-118, 142], [-170, 112], [-188, 50], [-178, 8, 1], [-156, -48], [-96, -86], [-44, -104],
  ];
  const body = smooth(P(OUTLINE));
  // the cloves as they show through: a bulge each, from the neck to the root plate
  const bulges = [
    [[-24, -112], [-118, -66], [-164, 6], [-168, 78], [-112, 130], [-86, 66], [-76, -20], [-44, -84]],
    [[-8, -116], [-72, -40], [-86, 50], [-58, 128], [0, 146], [54, 128], [66, 46], [46, -50]],
    [[22, -112], [92, -66], [142, -8], [156, 66], [112, 130], [80, 110], [82, 34], [58, -50]],
  ];
  let streaks = "";
  for (const [x0, bend, w] of [[-150, -158, 9], [-118, -126, 6], [-56, -72, 10], [-20, -30, 6], [30, 46, 11], [72, 104, 7], [128, 150, 9]]) {
    streaks += brush(P([[x0 * 0.2, -96], [bend * 0.86, -30], [bend, 40], [x0 * 0.7, 118]]), (t) => w * Math.sin(Math.PI * t) + 0.5, 30);
  }
  let roots = "";
  for (let i = 0; i < 20; i++) {
    const u = i / 19 - 0.5;
    roots += brush(P([[u * 62, 144], [u * 96 + (r() - 0.5) * 16, 160 + r() * 8], [u * 132 + (r() - 0.5) * 26, 172 + r() * 24]]), [6, 1.4], 8);
  }
  return [
    ink(roots, INK.arcilla),
    plated(
      "garlic",
      body,
      INK.arcilla,
      bulges.map((b) => ink(smooth(P(b)), INK.cream)).join("") +
        bulges.map((b, i) => inside(`bulge-${i}`, smooth(P(b)), ink(smooth(P(lifted(b, 0.86, 0.9, -12, -8))), INK.paper))).join("") +
        ink(streaks, INK.violeta, 'opacity="0.8"') +
        ink(bulges.map((b) => brush(P([b[0], b[1], b[2], b[3], b[4]]), (t) => 9 * Math.sin(Math.PI * t) + 1, 30)).join(""), INK.canela, 'opacity="0.8"') +
        ink(dots(r, 60, [at[0] - 180, at[1] - 90, at[0] + 180, at[1] + 140], [1.8, 3], (x, y) => Math.max(0, (x - at[0]) / 180 + (y - at[1]) / 150)), INK.lila),
    ),
    // the dry stem, twisted
    ink(smooth(P([[-30, -118], [-16, -162], [-30, -214, 1], [-6, -196], [6, -232, 1], [14, -196], [38, -214, 1], [20, -158], [30, -118]])), INK.cream),
    ink(brush(P([[-12, -112], [-6, -156], [-24, -206]]), [8, 2]) + brush(P([[8, -114], [2, -168], [6, -224]]), [7, 2]) + brush(P([[18, -116], [14, -162], [32, -206]]), [7, 2]), INK.arcilla),
  ].join("");
}

/** One clove: flat on one side, curved on the other, drawn out to a point. */
function clove(r, id, at, rot, scale, dressed) {
  const SHAPE = [[2, -112, 1], [22, -76], [48, -34], [58, 16], [46, 62], [18, 82], [-20, 82], [-40, 62], [-38, 12], [-24, -46]];
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(SHAPE));
  const lit = smooth(P(lifted(SHAPE, 0.86, 0.93, -10, -4)));
  return [
    ink(smooth(place(SHAPE, [at[0] + 12, at[1] + 18], rot, scale)), INK.key, 'opacity="0.35"'),
    plated(
      `clove-${id}`,
      body,
      dressed ? INK.lila : INK.arcilla,
      ink(lit, dressed ? INK.paper : INK.cream) +
        (dressed
          ? ink([-22, 6, 30].map((x) => brush(P([[x * 0.1, -96], [x, -20], [x * 1.2, 34], [x * 0.8, 80]]), (t) => 9 * Math.sin(Math.PI * t), 24)).join(""), INK.violeta, 'opacity="0.85"')
          : ink(brush(P([[0, -86], [-16, -20], [-20, 40]]), (t) => 12 * Math.sin(Math.PI * t), 24), INK.paper)),
    ),
    // the flat root end
    ink(brush(P([[-26, 76], [-2, 82], [28, 76]]), [15 * scale, 13 * scale]), INK.canela),
  ].join("");
}
