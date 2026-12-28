// Alcachofa: a compact head of overlapping scales, and one split to show the
// heart and the hairy choke.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.coral,
  draw(r) {
    return [whole(r, [524, 232], -18), half(r, [692, 424], 14)].join("");
  },
};

export default art;

/** One broad scale around (0,0), tip upwards, with the small notch at its end. */
function scale(at, rot, w, h, fill, lit, tip) {
  const P = (pts) => place(pts, at, rot);
  const outline = [[-w, h * 0.42], [-w * 0.96, -h * 0.14], [-w * 0.66, -h * 0.52], [-w * 0.18, -h * 0.66], [0, -h * 0.54, 1], [w * 0.18, -h * 0.66], [w * 0.66, -h * 0.52], [w * 0.96, -h * 0.14], [w, h * 0.42], [0, h * 0.66]];
  const shape = smooth(P(outline));
  return [
    // the shadow it throws on the row behind
    ink(smooth(P(outline.map(([x, y, c]) => [x * 1.02, y - 11, c]))), INK.umbria, 'opacity="0.75"'),
    ink(shape, fill),
    ink(smooth(P([[-w * 0.9, h * 0.34], [-w * 0.86, -h * 0.14], [-w * 0.6, -h * 0.48], [-w * 0.18, -h * 0.58], [w * 0.1, -h * 0.4], [-w * 0.04, h * 0.1], [-w * 0.36, h * 0.46]])), lit),
    ink(smooth(P([[-w * 0.56, -h * 0.55], [-w * 0.18, -h * 0.66], [0, -h * 0.54, 1], [w * 0.18, -h * 0.66], [w * 0.56, -h * 0.55], [w * 0.24, -h * 0.42], [0, -h * 0.36], [-w * 0.24, -h * 0.42]])), tip),
  ].join("");
}

function whole(r, at, rot) {
  const P = (pts) => place(pts, at, rot);
  const out = [ink(brush(P([[0, 150], [8, 226], [30, 306]]), [82, 58]), INK.olivo), ink(brush(P([[-22, 160], [-14, 232], [8, 300]]), [18, 12]), INK.salvia)];
  // rows from the tip down: each lower row overlaps the one above
  const rows = [
    { y: -150, xs: [-30, 30], w: 46, h: 96, fill: INK.lima, lit: INK.brote, tip: INK.ciruela },
    { y: -108, xs: [-66, 0, 66], w: 60, h: 118, fill: INK.olivo, lit: INK.oliva, tip: INK.ciruela },
    { y: -36, xs: [-112, -38, 38, 112], w: 68, h: 132, fill: INK.hoja, lit: INK.olivo, tip: INK.vino },
    { y: 42, xs: [-96, 0, 96], w: 86, h: 142, fill: INK.olivo, lit: INK.oliva, tip: INK.ciruela },
    { y: 112, xs: [-66, 62], w: 92, h: 118, fill: INK.hoja, lit: INK.olivo, tip: INK.olivo },
  ];
  for (const row of rows) {
    for (const x of row.xs) {
      const [p] = P([[x + (r() - 0.5) * 10, row.y + (x * x) / 620]]);
      out.push(scale(p, rot + x * 0.22, row.w, row.h, row.fill, row.lit, row.tip));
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
  ].join("");
}
