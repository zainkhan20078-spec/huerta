// Caqui Persimon (Rojo Brillante): smooth, squarish, under a big four-leafed calyx;
// cut across, it shows its eight-rayed star.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, leaf, oval, smooth } from "../lib/shapes.mjs";

const BODY = [
  [0, -168], [98, -174], [172, -140], [206, -56], [198, 48], [156, 126], [80, 178], [8, 190], [-76, 178],
  [-154, 128], [-198, 48], [-206, -56], [-170, -140], [-96, -174],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    const [x, y] = [498, 234];
    const at = (pts) => pts.map(([px, py]) => [x + px, y + py]);
    const body = smooth(at(BODY));

    return [
      ink(body, INK.ladrillo),
      inside(
        "persimmon",
        body,
        ink(smooth(at(BODY.map(([px, py]) => [px * 0.94 - 18, py * 0.93 - 14]))), INK.teja) +
          ink(smooth(at(BODY.map(([px, py]) => [px * 0.76 - 66, py * 0.86 - 34]))), INK.naranja) +
          ink(glint(r, x, y, 204, 180, { from: 160, to: 236, at: 0.74 }), INK.paja) +
          ink(dots(r, 80, [300, 60, 700, 430], [1.6, 3]), INK.ladrillo),
      ),
      calyx(r, 500, 92),
      cutHalf(r, 664, 448, 150),
    ].join("");
  },
};

export default art;

/** Four broad, dried sepals, curling up at their tips. */
function calyx(r, x, y) {
  const sepals = [
    [[x, y], [x - 76, y - 20], [x - 156, y + 6]],
    [[x, y], [x + 80, y - 14], [x + 154, y + 16]],
    [[x, y], [x - 26, y + 46], [x - 44, y + 108]],
    [[x, y], [x + 10, y - 40], [x + 40, y - 92]],
  ];
  return sepals
    .map((line, i) => {
      const half = (t) => (i > 1 ? 40 : 46) * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t * 0.96 + 0.04, 0.82))), 0.7);
      const b = leaf(line, half, { steps: 40, wave: 3, waves: 2.5 });
      return ink(b.d, INK.aceite) + ink(b.halfD(i % 2 ? 1 : -1), INK.olivo) + ink(brush(line, [8, 1.5]), INK.brote);
    })
    .concat(ink(smooth(oval(x, y, 26, 21, { count: 8, jitter: 0.15, r })), INK.cuero), ink(brush([[x, y], [x + 6, y - 24], [x + 24, y - 44]], [22, 17]), INK.nogal))
    .join("");
}

function cutHalf(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.93, { count: 12, jitter: 0.01, r }));
  const at = (a, f) => [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f * 0.93];
  let rays = "";
  let pips = "";
  for (let i = 0; i < 8; i++) {
    const a = -1.45 + (i * Math.PI) / 4;
    rays += brush([at(a, 0.1), at(a, 0.42), at(a, 0.74)], (t) => 3 + 34 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.08)) * t, 20);
    if (i % 2 === 0) pips += smooth(oval(...at(a, 0.5), 15, 8, { count: 7, rot: (a * 180) / Math.PI, r }));
  }
  return [
    ink(ring(1, 14, 22), INK.ladrillo),
    ink(ring(1), INK.teja),
    ink(ring(0.9), INK.naranja),
    ink(rays, INK.oro),
    ink(pips, INK.nogal),
    ink(smooth(oval(cx, cy, 20, 18, { count: 8, jitter: 0.2, r })), INK.cream),
  ].join("");
}
