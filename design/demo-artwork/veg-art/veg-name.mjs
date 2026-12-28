// Ñame: a heavy, knobbed tuber, dark, hairy and rough as bark, with a thick slice off the end to
// show its ivory flesh. Stubbier and far lumpier than the smooth tapers of yuca.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated } from "../veg-lib.mjs";

// a heavy log of a tuber: thick all along, never waisted, with lumps and a stubby offshoot
const TUBER = [
  [-236, -16], [-214, -74], [-160, -94], [-108, -88], [-50, -106], [4, -102], [48, -122], [104, -124], [142, -104],
  [190, -102], [228, -58], [234, 12], [210, 58], [224, 110], [186, 136], [140, 108], [86, 100], [28, 110], [-34, 96],
  [-96, 104], [-158, 92], [-214, 60],
];

const art = {
  ground: INK.cielo,
  draw(r) {
    return [tuber(r, [556, 214], -24, 1.04), slice(r, 640, 458, 128, 112)].join("");
  },
};

export default art;

function tuber(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(TUBER));
  // root hairs standing off the skin all round
  let hairs = "";
  for (let i = 0; i < TUBER.length; i++) {
    const [ax, ay] = TUBER[i];
    const [bx, by] = TUBER[(i + 1) % TUBER.length];
    // a few stray rootlets, in tufts rather than a fur
    if (i % 3 === 2) continue;
    for (let k = 0; k < 2; k++) {
      const t = 0.3 + k * 0.3 + r() * 0.2;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      const out = Math.atan2(y, x * 0.55) + (r() - 0.5) * 1.3;
      const len = 8 + r() * (i % 4 === 0 ? 34 : 14);
      hairs += brush(P([[x * 0.95, y * 0.95], [x + Math.cos(out) * len * 0.6, y + Math.sin(out) * len * 0.6 + (r() - 0.5) * 12], [x + Math.cos(out) * len, y + Math.sin(out) * len + (r() - 0.5) * 22]]), [6, 1.2], 8);
    }
  }
  // the bark splits in long ragged furrows, with flakes lifting beside them
  let folds = "";
  let flakes = "";
  for (const [x, y] of [[-176, -30], [-128, 26], [-92, -44], [-44, 36], [-14, -52], [48, 6], [74, -76], [112, 62], [134, -34], [172, 40], [-170, 36], [-10, 62], [106, -92]]) {
    folds += brush(P([[x - 30, y + 4], [x - 6, y - 5], [x + 10, y + 5], [x + 32, y - 3]]), (t) => 9 * Math.sin(Math.PI * t) + 0.8, 20);
    flakes += brush(P([[x - 20, y - 8], [x + 2, y - 15], [x + 24, y - 12]]), (t) => 8 * Math.sin(Math.PI * t) + 0.6, 14);
  }
  const box = [at[0] - 250, at[1] - 220, at[0] + 250, at[1] + 220];
  return [
    ink(hairs, INK.nogal),
    plated(
      "name",
      body,
      INK.nogal,
      ink(smooth(P(lifted(TUBER, 0.92, 0.88, -12, -14))), INK.siena) +
        ink(smooth(P(oval(-110, -32, 76, 28, { count: 13, jitter: 0.26, r }))) + smooth(P(oval(96, -74, 70, 34, { count: 13, jitter: 0.26, r }))), INK.cuero) +
        ink(flakes, INK.canela) +
        ink(folds, INK.nogal) +
        ink(dots(r, 260, box, [2, 4.6]), INK.nogal) +
        ink(dots(r, 110, box, [1.8, 3.2]), INK.canela),
    ),
  ].join("");
}

function slice(r, cx, cy, rx, ry) {
  const face = (f, dx = 0, dy = 0, jitter = 0.035) => smooth(oval(cx + dx, cy + dy, rx * f, ry * f, { count: 14, jitter, r }));
  return [
    ink(face(1, 18, 30), INK.nogal),
    ink(face(1, 0, 0, 0.06), INK.siena),
    ink(face(0.91), INK.arcilla),
    ink(face(0.85), INK.cream),
    ink(face(0.62, -8, -6, 0.14), INK.paper),
    inside("name-slice", face(0.82), ink(dots(r, 80, [cx - rx, cy - ry, cx + rx, cy + ry], [1.8, 3.4]), INK.arcilla) + ink(dots(r, 14, [cx - rx, cy - ry, cx + rx, cy + ry], [2, 3.2]), INK.canela)),
  ].join("");
}
