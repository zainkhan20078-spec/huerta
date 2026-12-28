// Champiñón: smooth white domes on short thick stems, one turned over to show the brown gills and
// one split down the middle.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated } from "../lib/veg.mjs";

const CAP = [
  [-158, 4], [-150, -56], [-106, -108], [-34, -134], [46, -132], [112, -102], [152, -50], [158, 6], [134, 30], [66, 40],
  [0, 44], [-66, 40], [-134, 30],
];
const STEM = [[-62, 20], [62, 20], [58, 86], [70, 138], [44, 168], [-6, 174], [-52, 164], [-68, 132], [-56, 82]];

const art = {
  ground: INK.petroleo,
  draw(r) {
    return [
      whole(r, "back", [722, 156], 22, 0.84),
      whole(r, "front", [500, 172], -20, 1.04),
      under(r, [702, 356], 122),
      half(r, [564, 440], 14, 0.86),
    ].join("");
  },
};

export default art;

function whole(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const cap = smooth(P(CAP));
  const stem = smooth(P(STEM));
  const box = [at[0] - 170 * scale, at[1] - 150 * scale, at[0] + 170 * scale, at[1] + 60];
  return [
    ink(smooth(place(STEM, [at[0] + 10, at[1] + 14], rot, scale)), INK.nogal, 'opacity="0.45"'),
    plated(`champ-stem-${id}`, stem, INK.arcilla, ink(smooth(P(lifted(STEM, 0.82, 1, -10, -2))), INK.cream) + ink(brush(P([[-30, 50], [-34, 100], [-24, 150]]), (t) => 12 * Math.sin(Math.PI * t), 20), INK.paper)),
    // the ring of veil where cap meets stem
    ink(brush(P([[-70, 42], [-20, 60], [30, 58], [72, 40]]), (t) => 20 * Math.sin(Math.PI * t) + 4, 24), INK.cream),
    ink(smooth(place(CAP, [at[0] + 10, at[1] + 16], rot, scale)), INK.nogal, 'opacity="0.45"'),
    plated(
      `champ-cap-${id}`,
      cap,
      INK.arcilla,
      ink(smooth(P(lifted(CAP, 0.93, 0.9, -10, -10))), INK.cream) +
        ink(smooth(P(lifted(CAP, 0.66, 0.6, -34, -40))), INK.paper) +
        // a little compost still clinging
        ink(dots(r, 30, box, [2, 4.6], (x, y) => Math.max(0, (x - at[0]) / 130 + (y - at[1]) / 150)), INK.cuero) +
        ink(dots(r, 16, box, [1.8, 3]), INK.canela),
    ),
    // the rolled edge
    ink(brush(P([[-150, 8], [-100, 33], [0, 43], [100, 33], [150, 10]]), [10, 10], 40), INK.canela),
  ].join("");
}

/** Turned over: the white rim, the dense brown gills and the stump of the stem. */
function under(r, [cx, cy], R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.86, { count: 12, jitter: 0.012, r }));
  let dark = "";
  let pale = "";
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + (r() - 0.5) * 0.05;
    const at = (f) => [cx - 6 + Math.cos(a) * R * f, cy - 4 + Math.sin(a) * R * f * 0.86];
    const line = brush([at(0.3), at(0.78)], [3, 8], 6);
    if (i % 2) dark += line;
    else pale += line;
  }
  return [
    ink(ring(1, 12, 20), INK.nogal, 'opacity="0.55"'),
    ink(ring(1), INK.cream),
    ink(ring(0.84), INK.cuero),
    ink(dark, INK.nogal),
    ink(pale, INK.arcilla),
    ink(ring(0.36), INK.cream),
    ink(ring(0.27), INK.arcilla),
    ink(smooth(oval(cx - 12, cy - 10, R * 0.19, R * 0.16, { count: 9, jitter: 0.1, r })), INK.paper),
  ].join("");
}

/** Split top to foot: firm white flesh, a brown band of gills tucked under the cap. */
function half(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const SHAPE = [
    [-162, 8], [-152, -58], [-104, -112], [-28, -138], [48, -134], [116, -104], [156, -48], [160, 10], [134, 42], [78, 30],
    [62, 60], [60, 110], [70, 152], [40, 174], [-38, 174], [-70, 150], [-60, 108], [-62, 60], [-80, 30], [-136, 42],
  ];
  const gill = (s) => brush(P([[s * 140, 26], [s * 106, -8], [s * 66, -16], [s * 36, 8], [s * 34, 36]]), (t) => 25 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.08)) + 2, 30);
  let lines = "";
  for (const s of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const x = s * (122 - i * 13);
      lines += brush(P([[x, 6 - Math.sin((i / 6) * Math.PI) * 18], [x - s * 3, 24 - Math.sin((i / 6) * Math.PI) * 18]]), [5, 2], 4);
    }
  }
  return [
    ink(smooth(place(SHAPE, [at[0] + 12, at[1] + 20], rot, scale)), INK.nogal, 'opacity="0.55"'),
    ink(smooth(P(SHAPE)), INK.arcilla),
    ink(smooth(P(lifted(SHAPE, 0.93, 0.93, 0, 1))), INK.paper),
    ink(gill(-1) + gill(1), INK.cuero),
    ink(lines, INK.nogal),
    ink(brush(P([[-4, -40], [2, 40], [-2, 150]]), (t) => 26 * Math.sin(Math.PI * t) + 2, 24), INK.cream),
  ].join("");
}
