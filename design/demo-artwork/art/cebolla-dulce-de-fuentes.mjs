// Cebolla dulce de Fuentes de Ebro: very big, squat and pale as straw, with thick white layers.
// It fills the frame; beside it a wedge showing how deep and juicy those layers are.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    const [x, y] = [556, 222];
    const at = (pts) => pts.map(([px, py, c]) => [x + px, y + py, c]);
    const BODY = [
      [-30, -166], [30, -166], [96, -148], [184, -112], [240, -40], [240, 44], [196, 116], [104, 160], [0, 170],
      [-108, 158], [-196, 112], [-240, 42], [-236, -44], [-182, -114], [-96, -152],
    ];
    const body = smooth(at(BODY));
    const lit = smooth(at(BODY.map(([px, py]) => [px * 0.93 - 18, py * 0.92 - 12])));
    const meridians = [-206, -140, -78, -14, 52, 118, 184]
      .map((bulge) => brush(at([[bulge * 0.07, -166], [bulge * 0.66, -106], [bulge, 2], [bulge * 0.76, 106], [bulge * 0.14, 170]]), (t) => 1 + 6.5 * Math.sin(Math.PI * t), 32))
      .join("");

    return [
      roots(r, x, y + 164),
      ink(body, INK.canela),
      inside(
        "fuentes",
        body,
        ink(lit, INK.arcilla) +
          ink(smooth(at(BODY.map(([px, py]) => [px * 0.74 - 40, py * 0.8 - 22]))), INK.paja) +
          ink(meridians, INK.canela, 'opacity="0.75"') +
          ink(glint(r, x, y, 238, 168, { from: 178, to: 244, at: 0.72, count: 56, size: 5 }), INK.paper) +
          ink(dots(r, 90, [x - 240, y - 160, x + 240, y + 170], [1.6, 3], (px, py) => Math.max(0, (px - x) / 240 + (py - y) / 170 - 0.1)), INK.canela),
      ),
      // a short dry neck
      ink(smooth(at([[-34, -156], [-22, -186], [-44, -218, 1], [-12, -200], [0, -228, 1], [14, -198], [44, -214, 1], [26, -184], [36, -158]])), INK.arcilla),
      ink(brush(at([[-10, -160], [-10, -186], [-32, -210]]), [6, 2]) + brush(at([[6, -162], [4, -190], [0, -218]]), [6, 2]) + brush(at([[18, -160], [20, -184], [38, -208]]), [6, 2]), INK.cuero),
      wedge(r),
    ].join("");
  },
};

export default art;

function roots(r, x, y) {
  let d = "";
  for (let i = 0; i < 22; i++) {
    const u = i / 21 - 0.5;
    const len = 22 + r() * 30;
    d += brush([[x + u * 74, y], [x + u * 104 + (r() - 0.5) * 14, y + len * 0.55], [x + u * 144 + (r() - 0.5) * 28, y + len]], [6, 1.4], 8);
  }
  return ink(d, INK.cream);
}

/** A wedge lying on its skin: one flat cut face, layer inside layer, white and thick. */
function wedge(r) {
  // the flat side is up; the layers all curve round the middle of that edge
  const C = [674, 448];
  const FACE = [
    [-152, 4, 1], [-122, 62], [-64, 104], [16, 118], [92, 100], [142, 58], [164, -12, 1], [92, 0], [6, 2], [-80, 8],
  ];
  const layer = (f, dx = 0, dy = 0) => smooth(FACE.map(([x, y, c]) => [C[0] + dx + x * f, C[1] + dy + y * f, c]));
  return [
    ink(layer(1.02, 12, 22), INK.cuero),
    ink(layer(1.02), INK.arcilla),
    ink(layer(0.91), INK.paper),
    ...[0.72, 0.52, 0.32].map((f, i) => ink(layer(f + 0.045), [INK.brote, INK.brote, INK.lima][i]) + ink(layer(f), INK.paper)),
    ink(layer(0.16), INK.lima),
    // the root end it keeps at one tip
    ink(brush([[518, 446], [530, 458], [538, 478]], [13, 11]), INK.cuero),
    ink([[500, 432], [496, 456], [504, 480]].map(([x, y]) => brush([[524, 456], [(524 + x) / 2, (456 + y) / 2 - 3], [x, y]], [8, 2], 8)).join(""), INK.cream),
    ink(dots(r, 22, [560, 456, 800, 548], [2, 3.4]), INK.paja),
  ].join("");
}
