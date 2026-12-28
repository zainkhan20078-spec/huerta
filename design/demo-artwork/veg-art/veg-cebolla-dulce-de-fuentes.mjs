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

/** A quarter cut from the onion: layer arching over layer, white and thick. */
function wedge(r) {
  // the heart of the onion sits at the point; every layer arches round it
  const O = [600, 560];
  const arc = (R, from, to) =>
    Array.from({ length: 9 }, (_, i) => {
      const a = ((from + ((to - from) * i) / 8) * Math.PI) / 180;
      return [O[0] + Math.cos(a) * R, O[1] + Math.sin(a) * R * 0.96, i === 0 || i === 8 ? 1 : 0];
    });
  const slab = (R, dx = 0, dy = 0) => smooth([[O[0], O[1], 1], ...arc(R, -104, -4)].map(([x, y, c]) => [x + dx, y + dy, c]));
  return [
    // its thickness, seen along the skin
    ink(slab(206, 30, 14), INK.cuero),
    ink(slab(194, 22, 10), INK.cream),
    ink(slab(204), INK.arcilla),
    ink(slab(186), INK.paper),
    ...[154, 114, 74].map((R, i) => ink(slab(R + 10), [INK.brote, INK.brote, INK.lima][i]) + ink(slab(R), INK.paper)),
    ink(slab(38), INK.lima),
    // the stub of the root plate at the point
    ink(brush([[O[0] - 12, O[1] - 6], [O[0] + 4, O[1] + 4], [O[0] + 30, O[1] + 6]], [17, 13]), INK.cuero),
    ink([-16, 0, 16].map((u) => brush([[O[0] + u, O[1] + 4], [O[0] + u * 1.6 - 6, O[1] + 30]], [8, 2])).join(""), INK.cream),
    ink(dots(r, 26, [560, 380, 780, 520], [2, 3.4]), INK.paja),
  ].join("");
}
