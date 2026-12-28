// Alcachofa: a compact egg of broad overlapping scales, and one split to show the
// heart and the hairy choke.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.coral,
  draw(r) {
    return [whole(r, [516, 262], -16), half(r, [696, 436], 14)].join("");
  },
};

export default art;

/** One broad scale around (0,0): rounded shoulders, a nick at the tip. */
function scale(at, rot, w, h, fill, lit, tip) {
  const P = (pts) => place(pts, at, rot);
  const outline = [[-w, h * 0.42], [-w * 0.98, -h * 0.12], [-w * 0.62, -h * 0.5], [-w * 0.16, -h * 0.62], [0, -h * 0.5, 1], [w * 0.16, -h * 0.62], [w * 0.62, -h * 0.5], [w * 0.98, -h * 0.12], [w, h * 0.42], [0, h * 0.6]];
  const shape = smooth(P(outline));
  return [
    // the shadow it throws on the row above
    ink(smooth(P(outline.map(([x, y, c]) => [x * 1.02, y - 9, c]))), INK.bosque),
    ink(shape, fill),
    ink(smooth(P([[-w * 0.88, h * 0.3], [-w * 0.86, -h * 0.12], [-w * 0.56, -h * 0.46], [-w * 0.16, -h * 0.55], [w * 0.06, -h * 0.34], [-w * 0.08, h * 0.12], [-w * 0.4, h * 0.44]])), lit),
    tip ? ink(smooth(P([[-w * 0.36, -h * 0.57], [-w * 0.14, -h * 0.62], [0, -h * 0.5, 1], [w * 0.14, -h * 0.62], [w * 0.36, -h * 0.57], [0, -h * 0.4]])), tip) : "",
  ].join("");
}

function whole(r, at, rot) {
  const P = (pts) => place(pts, at, rot);
  const egg = smooth(P([[0, -188, 1], [62, -162], [122, -96], [152, -8], [144, 80], [96, 146], [30, 168], [-30, 168], [-96, 146], [-144, 80], [-152, -8], [-122, -96], [-62, -162]]));
  const out = [
    ink(brush(P([[0, 140], [8, 222], [32, 312]]), [78, 56]), INK.olivo),
    ink(brush(P([[-22, 150], [-14, 228], [10, 304]]), [18, 12]), INK.salvia),
    ink(egg, INK.verde),
  ];
  // rows from the point down, each overlapping the one above
  const rows = [
    { y: -130, xs: [-30, 30], w: 44, h: 92, tip: INK.ciruela },
    { y: -84, xs: [-70, 0, 70], w: 56, h: 106, tip: INK.ciruela },
    { y: -20, xs: [-96, -32, 34, 98], w: 58, h: 112, tip: null },
    { y: 46, xs: [-80, 0, 80], w: 72, h: 120, tip: INK.vino },
    { y: 108, xs: [-52, 52], w: 84, h: 110, tip: null },
  ];
  for (const [k, row] of rows.entries()) {
    for (const x of row.xs) {
      const [p] = P([[x + (r() - 0.5) * 8, row.y + (x * x) / 560]]);
      out.push(scale(p, rot + x * 0.2, row.w, row.h, k % 2 ? INK.hoja : INK.olivo, k % 2 ? INK.lima : INK.oliva, row.tip));
    }
  }
  return out.join("");
}

function half(r, at, rot) {
  const P = (pts) => place(pts, at, rot, 0.98);
  const outline = [[0, -168, 1], [62, -126], [110, -62], [128, 14], [110, 84], [62, 126], [26, 134], [20, 214, 1], [-20, 214, 1], [-26, 134], [-62, 126], [-110, 84], [-128, 14], [-110, -62], [-62, -126]];
  const body = smooth(P(outline));
  let layers = "";
  for (const [f, c] of [[0.9, INK.olivo], [0.8, INK.brote], [0.7, INK.lima], [0.6, INK.brote]]) {
    layers += ink(smooth(P([[0, -168 * f, 1], [86 * f, -84 * f], [118 * f, 24 * f], [70 * f, 108], [0, 126], [-70 * f, 108], [-118 * f, 24 * f], [-86 * f, -84 * f]])), c);
  }
  let choke = "";
  for (let i = 0; i < 46; i++) {
    const u = i / 45 - 0.5;
    choke += brush(P([[u * 62, 30], [u * 76 + (r() - 0.5) * 8, -12], [u * 100 + (r() - 0.5) * 10, -54 + Math.abs(u) * 30]]), [4.4, 1], 6);
  }
  const tips = [-2, -1, 0, 1, 2].map((i) => smooth(P([[i * 18 - 9, -44], [i * 26, -104 + Math.abs(i) * 14, 1], [i * 18 + 9, -44]]))).join("");
  return [
    ink(smooth(place(outline, [at[0] + 14, at[1] + 22], rot, 0.98)), INK.key, 'opacity="0.35"'),
    ink(body, INK.verde),
    inside("heart", body, layers + ink(tips, INK.lila) + ink(smooth(P([[-72, 34], [-30, 22], [0, 34], [30, 22], [72, 34], [56, 108], [22, 140], [16, 222], [-16, 222], [-22, 140], [-56, 108]])), INK.cream) + ink(choke, INK.paja) + ink(brush(P([[-4, 120], [-2, 170], [0, 210]]), [10, 8]), INK.brote)),
    ink(smooth(oval(...P([[0, 214]])[0], 24, 9, { count: 8, rot, r })), INK.canela),
  ].join("");
}
