// Ñame: a huge knobbed tuber with toes at its foot, rough as bark, and a half slice off it to
// show the white flesh. Far fatter and lumpier than the smooth tapers of yuca.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated } from "../lib/veg.mjs";

// a blunt narrow end swelling into two uneven lobes
const TUBER = [
  [-232, -96], [-204, -140], [-150, -148], [-98, -116], [-38, -122], [44, -134], [128, -122], [198, -84], [240, -22], [240, 44],
  [266, 94], [250, 146], [204, 164], [166, 138], [146, 106], [122, 142], [80, 156], [46, 130], [30, 98], [-22, 112], [-64, 96],
  [-84, 56], [-134, 40], [-186, -2], [-228, -46],
];
// a slice cut across and halved: one straight side
const SLICE = [[-126, -20, 1], [-40, -34], [60, -40], [126, -38, 1], [110, 34], [62, 82], [-4, 96], [-72, 78], [-114, 36]];

const art = {
  ground: INK.cielo,
  draw(r) {
    return [tuber(r, [556, 196], -6, 0.98), slice(r, [662, 466], -10, 1.04)].join("");
  },
};

export default art;

function tuber(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(TUBER));
  const box = [at[0] - 260, at[1] - 210, at[0] + 260, at[1] + 210];
  // a few wiry rootlets
  const roots = [[[254, 132], [282, 150], [288, 176]], [[92, 152], [86, 178], [98, 198]], [[-60, 96], [-84, 118], [-82, 140]], [[-206, -136], [-230, -154], [-254, -150]], [[-222, -52], [-250, -44], [-262, -24]]]
    .map((l) => brush(P(l), [7, 1.5], 14))
    .join("");
  // bark: short ragged cracks in broken rows
  let cracks = "";
  for (let y = -104; y < 160; y += 30) {
    for (let x = -200 + ((y / 30) % 2) * 34; x < 240; x += 74) {
      const [jx, jy, len] = [(r() - 0.5) * 30, (r() - 0.5) * 16, 22 + r() * 30];
      cracks += brush(P([[x + jx - len / 2, y + jy], [x + jx, y + jy + (r() - 0.5) * 14], [x + jx + len / 2, y + jy + (r() - 0.5) * 10]]), (t) => 7 * Math.sin(Math.PI * t) + 0.6, 12);
    }
  }
  const flakes = [[-116, -40], [-20, -76], [96, -78], [20, 16], [-70, 20], [150, -20]]
    .map(([x, y]) => smooth(oval(...P([[x, y]])[0], 34 + r() * 16, 15 + r() * 8, { count: 11, rot: rot + (r() - 0.5) * 30, jitter: 0.34, r })))
    .join("");
  return [
    ink(smooth(P(TUBER.map(([x, y]) => [x + 10, y + 18]))), INK.key, 'opacity="0.35"'),
    ink(roots, INK.nogal),
    plated(
      "name",
      body,
      INK.nogal,
      ink(smooth(P(lifted(TUBER, 0.93, 0.9, -12, -14))), INK.siena) +
        ink(flakes, INK.cuero) +
        ink(cracks, INK.nogal) +
        ink(dots(r, 200, box, [2, 4]), INK.nogal) +
        ink(dots(r, 80, box, [1.8, 3]), INK.canela),
    ),
  ].join("");
}

function slice(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const ring = (fx, fy = fx, dx = 0, dy = 0) => smooth(P(lifted(SLICE, fx, fy, dx, dy)));
  const flesh = ring(0.88, 0.82, 0, 1);
  const box = [at[0] - 130 * scale, at[1] - 50 * scale, at[0] + 130 * scale, at[1] + 100 * scale];
  return [
    ink(ring(1.02, 1.04, 14, 26), INK.nogal),
    ink(ring(1), INK.siena),
    ink(ring(0.94, 0.91, 0, 0), INK.arcilla),
    ink(flesh, INK.paper),
    inside("name-slice", flesh, ink(ring(0.66, 0.6, -8, -2), INK.cream) + ink(dots(r, 90, box, [1.8, 3.4]), INK.canela, 'opacity="0.7"')),
    ink(dots(r, 14, [at[0] - 80, at[1] - 6, at[0] - 24, at[1] + 40], [2.4, 4]), INK.paper),
  ].join("");
}
