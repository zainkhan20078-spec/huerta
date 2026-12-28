// Limón Fino: the pointed nipple and pinched stalk end are what separate it from an
// orange; a cut half shows the pale wheel.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, place, smooth } from "../lib/shapes.mjs";

const BODY = [
  [-232, 2, 1], [-196, -26], [-152, -90], [-62, -136], [52, -138], [136, -104], [184, -52], [206, -22],
  [232, -14], [234, 14], [206, 24], [184, 56], [136, 106], [52, 140], [-62, 138], [-152, 90], [-196, 28],
];

const art = {
  ground: INK.turquesa,
  draw(r) {
    const at = [512, 214];
    const P = (pts) => place(pts, at, 27, 1.02);
    const body = smooth(P(BODY));
    const lit = smooth(P(BODY.map(([x, y, c]) => [x * 0.95 - 8, y * 0.86 - 24, c])));
    const shadeSide = (x, y) => Math.max(0, (y - 214) / 190 + (x - 512) / 420 - 0.06);

    return [
      foliage([[716, 318], [796, 236], [806, 112], [746, -6]], pointed(68), { side: -1, width: 5 }),
      foliage([[714, 310], [690, 190], [622, 76], [520, -14]], pointed(62), { side: 1, width: 4.5 }),
      ink(body, INK.ocre),
      inside(
        "lemon",
        body,
        ink(lit, INK.limon) +
          ink(dots(r, 420, [270, 20, 760, 430], [2.2, 4.2], shadeSide), INK.ocre) +
          ink(dots(r, 200, [270, 20, 760, 430], [1.6, 3]), INK.oro) +
          ink(glint(r, 512, 214, 210, 134, { rot: 27, from: 186, to: 272, at: 0.72 }), INK.paper),
      ),
      ink(smooth(oval(721, 320, 20, 15, { count: 7, rot: 27, r })), INK.olivo),
      cutHalf(r, 650, 462, 158),
    ].join("");
  },
};

export default art;

function cutHalf(r, cx, cy, R) {
  const squash = 0.88;
  const at = (a, f) => [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f * squash];
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * squash, { count: 12, jitter: 0.008, r }));
  let segments = "";
  let vesicles = "";
  for (let i = 0; i < 8; i++) {
    const a0 = -1.75 + (i / 8) * Math.PI * 2 + 0.05;
    const a1 = -1.75 + ((i + 1) / 8) * Math.PI * 2 - 0.05;
    const mid = (a0 + a1) / 2;
    segments += smooth([[...at(mid, 0.14), 1], at(a0, 0.45), at(a0 + 0.01, 0.73), at(a0 + 0.09, 0.81), at(mid, 0.83), at(a1 - 0.09, 0.81), at(a1 - 0.01, 0.73), at(a1, 0.45)]);
    for (let k = 0; k < 4; k++) {
      const a = mid + (k - 1.5) * 0.11;
      const start = 0.34 + r() * 0.2;
      vesicles += brush([at(mid + (a - mid) * 0.5, start), at(a, start + 0.17), at(a, start + 0.31)], (t) => 1 + 9 * t * (1 - t * 0.35), 10);
    }
  }
  return [
    ink(ring(1.0, 16, 24), INK.ocre),
    ink(ring(1.0), INK.limon),
    ink(ring(0.9), INK.paper),
    ink(segments, INK.paja),
    ink(vesicles, INK.paper),
    ink(smooth(oval(cx, cy, 16, 13, { count: 7, jitter: 0.1, r })), INK.paper),
  ].join("");
}
