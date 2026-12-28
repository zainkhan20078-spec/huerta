// Boniato: a long spindle of a root, pointed at both ends, purple-red outside. The one beside
// it is split lengthwise to show the solid orange flesh.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";
import { lifted, mixed, plated } from "../lib/veg.mjs";

const ROOT = [
  [-268, 14, 1], [-214, -30], [-146, -68], [-58, -90], [42, -92], [134, -76], [212, -46], [276, -4, 1],
  [214, 36], [130, 66], [34, 84], [-64, 80], [-150, 60], [-216, 40],
];
const SPLIT = [[-178, 8, 1], [-132, -36], [-56, -66], [44, -70], [128, -46], [180, -2, 1], [128, 40], [44, 66], [-56, 62], [-132, 40]];

const art = {
  ground: INK.cielo,
  draw(r) {
    return [
      root(r, "back", [724, 128], 34, 0.82),
      root(r, "front", [558, 224], -18, 1.02),
      split(r, [662, 458], -9, 1.02),
    ].join("");
  },
};

export default art;

function root(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(ROOT));
  const box = [at[0] - 290 * scale, at[1] - 190 * scale, at[0] + 290 * scale, at[1] + 190 * scale];
  // long shallow furrows running with the root, and a few short cross marks
  const furrows = [[[-214, -6], [-120, -22], [-20, -18]], [[-60, 30], [60, 40], [178, 14]], [[20, -54], [110, -44], [196, -22]], [[-170, 30], [-108, 40], [-48, 38]]]
    .map((f) => brush(P(f), (t) => 8 * Math.sin(Math.PI * t) + 0.6, 24))
    .join("");
  const marks = [[-132, -46], [-40, 6], [72, -18], [128, 30], [-6, -66], [-190, 20], [210, 2]]
    .map(([x, y]) => brush(P([[x - 3, y - 15], [x + 3, y], [x - 1, y + 16]]), (t) => 8 * Math.sin(Math.PI * t) + 0.6, 12))
    .join("");
  const tails =
    brush(P([[-262, 12], [-300, 26], [-318, 14], [-344, 26]]), [13, 2], 24) +
    brush(P([[268, -4], [306, -8], [330, 8]]), [10, 2], 16) +
    brush(P([[-246, 22], [-266, 48], [-292, 54]]), [6, 1.5], 12);
  return [
    ink(smooth(P(ROOT.map(([x, y, c]) => [x + 10, y + 18, c]))), INK.key, 'opacity="0.35"'),
    ink(tails, INK.vino),
    plated(
      `boniato-${id}`,
      body,
      INK.vino,
      mixed(smooth(P(lifted(ROOT, 0.95, 0.86, -8, -13))), INK.ladrillo, INK.violeta, 0.32) +
        ink(brush(P([[-200, -36], [-70, -66], [70, -64], [190, -34]]), (t) => 26 * Math.sin(Math.PI * t), 40), INK.coral, 'opacity="0.75"') +
        ink(dots(r, 130, box, [1.8, 3.4]), INK.vino) +
        ink(dots(r, 46, box, [1.6, 2.8]), INK.rosa) +
        ink(furrows + marks, INK.vino),
    ),
  ].join("");
}

/** Split lengthwise: a thin skin, the pale ring under it and orange flesh with its fibres. */
function split(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const ring = (fx, fy, dx = 0, dy = 0) => smooth(P(lifted(SPLIT, fx, fy, dx, dy)));
  const flesh = ring(0.9, 0.83, -2, -3);
  const box = [at[0] - 170 * scale, at[1] - 60 * scale, at[0] + 170 * scale, at[1] + 60 * scale];
  const fibres = [[[-138, 4], [-50, -6], [40, 2], [130, -6]], [[-104, -26], [-30, -38], [60, -34]], [[-84, 30], [4, 34], [100, 22]]]
    .map((f) => brush(P(f), (t) => 7 * Math.sin(Math.PI * t) + 0.6, 30))
    .join("");
  return [
    ink(ring(1.02, 1.04, 10, 18), INK.key, 'opacity="0.38"'),
    ink(ring(1, 1), INK.vino),
    ink(ring(0.95, 0.91, -1, -2), INK.paja),
    ink(flesh, INK.naranja),
    inside("boniato-split", flesh, ink(dots(r, 46, box, [2, 3.6]), INK.teja) + ink(dots(r, 34, box, [1.8, 3]), INK.paja)),
    ink(fibres, INK.oro),
  ].join("");
}
