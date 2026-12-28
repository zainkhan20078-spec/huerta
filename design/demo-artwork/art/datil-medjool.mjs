// Dátil Medjool: big, soft, deeply wrinkled dates laid in their box, one split on
// its long stone.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const DATE = [[-120, -4], [-104, -40], [-56, -56], [10, -54], [72, -54], [112, -32], [122, 6], [104, 40], [56, 56], [-12, 52], [-68, 54], [-108, 32]];

const art = {
  ground: INK.lavanda,
  draw(r) {
    const tray = smooth([[402, 10, 1], [860, -30, 1], [890, 318, 1], [498, 392, 1]]);
    const inner = smooth([[432, 34, 1], [840, -2, 1], [864, 292, 1], [520, 354, 1]]);
    let frill = "";
    for (let i = 0; i < 17; i++) {
      const [x, y] = [520 + i * 21, 354 - i * 3.9];
      frill += brush([[x - 12, y + 2], [x, y - 16], [x + 12, y - 3]], () => 9, 10);
    }
    return [
      ink(smooth([[418, 34, 1], [874, -6, 1], [904, 338, 1], [516, 416, 1]]), INK.key, 'opacity="0.24"'),
      ink(tray, INK.cuero),
      ink(inner, INK.cream),
      ink(frill, INK.paper),
      date(r, "a", [536, 100], 74, 1.0),
      date(r, "b", [648, 120], 80, 1.04),
      date(r, "c", [760, 108], 72, 1.0),
      date(r, "d", [566, 254], 70, 0.94),
      date(r, "e", [682, 240], 82, 0.98),
      date(r, "f", [794, 226], 74, 0.96),
      split(r, [640, 462], -16, 1.14),
    ].join("");
  },
};

export default art;

/** Loose skin in long folds, with a dull shine along the top. */
function date(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(DATE));
  const folds = [[-96, -20, 34, -30], [-70, 14, 56, 2], [-40, 34, 88, 22], [4, -12, 104, -20], [-108, 6, -44, 18]]
    .map(([x0, y0, x1, y1]) => brush(P([[x0, y0], [(x0 + x1) / 2, (y0 + y1) / 2 + 12 * (r() - 0.3)], [x1, y1]]), (t) => 11 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.06)), 20))
    .join("");
  return [
    ink(smooth(P(DATE.map(([x, y]) => [x + 6, y + 16]))), INK.key, 'opacity="0.3"'),
    ink(body, INK.nogal),
    inside(
      `date-${id}`,
      body,
      ink(smooth(P(DATE.map(([x, y]) => [x * 0.95 - 4, y * 0.84 - 9]))), INK.siena) + ink(folds, INK.nogal) + ink(brush(P([[-88, -28], [-30, -38], [46, -34]]), (t) => 13 * Math.sin(Math.PI * t), 24), INK.cuero) + ink(dots(r, 24, [at[0] - 110, at[1] - 110, at[0] + 110, at[1] + 110], [1.6, 3]), INK.canela),
    ),
    // the little woody cap
    ink(smooth(P([[-126, -18], [-108, -16], [-104, 8], [-122, 14]])), INK.arcilla),
  ].join("");
}

function split(r, at, rot, scale) {
  const P = (pts, f = 1, g = f) => place(pts.map(([x, y]) => [x * f, y * g]), at, rot, scale);
  const flesh = smooth(P(DATE, 0.92, 0.8));
  const stone = smooth(P([[-74, 0], [-48, -17], [10, -20], [56, -13], [76, 0], [52, 15], [2, 19], [-50, 14]]));
  return [
    ink(smooth(P(DATE.map(([x, y]) => [x + 6, y + 18]))), INK.key, 'opacity="0.3"'),
    ink(smooth(P(DATE)), INK.nogal),
    ink(flesh, INK.cuero),
    inside("flesh", flesh, ink(smooth(P(DATE, 0.72, 0.54)), INK.teja, 'opacity="0.7"') + ink(dots(r, 46, [at[0] - 130, at[1] - 70, at[0] + 130, at[1] + 70], [2, 4]), INK.arcilla)),
    ink(smooth(P([[-84, 2], [-54, -24], [10, -28], [62, -20], [86, 0], [60, 22], [2, 27], [-56, 21]])), INK.siena),
    ink(stone, INK.arcilla),
    inside("stone", stone, ink(smooth(P([[-66, -4], [-40, -16], [16, -18], [60, -8], [20, -4], [-30, 0]])), INK.paja)),
    // the groove down the stone
    ink(brush(P([[-58, 3], [0, 0], [60, 2]]), (t) => 6 * Math.sin(Math.PI * t), 24), INK.cuero),
  ].join("");
}
