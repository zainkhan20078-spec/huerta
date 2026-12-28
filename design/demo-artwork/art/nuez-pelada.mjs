// Nuez pelada: two shelled halves, golden brown with a paler inner edge, each with its two
// lobes and fine winding folds, so it is never mistaken for the walnuts still in their shell.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

// the right-hand lobe: rounded, with two shallow notches, drawn in at the middle where the
// bridge joins the pair
const LOBE = [
  [16, -96], [40, -117], [76, -119], [108, -103], [127, -74], [122, -52], [137, -26], [139, 6], [128, 24], [136, 52],
  [121, 88], [94, 111], [62, 117], [36, 110], [18, 90], [24, 60], [14, 32], [8, 0], [14, -34], [26, -62],
];

// the few deep folds of one lobe: hooked every which way, never running in step
const FOLDS = [
  [[18, -78], [44, -62], [78, -80]],
  [[94, -100], [84, -70], [108, -50], [134, -54]],
  [[16, -36], [44, -30], [44, 2]],
  [[134, -24], [102, -18], [90, 8], [66, 8]],
  [[138, 24], [112, 34], [114, 64]],
  [[14, 30], [40, 36], [58, 58], [50, 84]],
  [[80, 36], [76, 66], [98, 86], [112, 84]],
  [[26, 74], [34, 98], [60, 104]],
];

const art = {
  ground: INK.petroleo,
  draw(r) {
    return [half(r, "a", [566, 190], -20, 1.24), half(r, "b", [692, 462], 34, 0.96)].join("");
  },
};

export default art;

function half(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const flip = (pts, side) => pts.map(([x, y]) => [x * side, y]);
  const outline = (side, dx = 0, dy = 0, f = 1) => smooth(P(flip(LOBE, side).map(([x, y]) => [x * f + dx, y * f + dy])));
  const lobe = (side) => {
    const shape = outline(side);
    let crease = "";
    let lip = "";
    for (const fold of FOLDS) {
      const line = P(flip(fold, side));
      // the light catches the ridge just above and left of each fold
      lip += brush(line.map(([x, y]) => [x - 5 * scale, y - 6 * scale]), (t) => 7 * scale * Math.sin(Math.PI * t) + 0.6, 30);
      crease += brush(line, (t) => (2.6 + 4.6 * Math.sin(Math.PI * t)) * scale, 30);
    }
    // the edge that faced the other half is paler, where the skin is thinnest
    const inner = brush(P(flip([[26, -100], [34, -64], [22, -34], [18, 0], [24, 32], [34, 62], [30, 96]], side)), (t) => 11 * scale * Math.sin(Math.PI * (0.1 + t * 0.8)), 40);
    return [
      ink(shape, INK.cuero),
      inside(
        `${id}-${side > 0 ? "r" : "l"}`,
        shape,
        ink(outline(side, -7, -9, 0.95), INK.canela) + ink(outline(side, -22, -24, 0.8), INK.arcilla) + ink(inner, INK.paja) + ink(lip, INK.paja) + ink(crease, INK.siena),
      ),
    ].join("");
  };
  return [
    ink(outline(1, 12, 18) + outline(-1, 12, 18), INK.key, 'opacity="0.34"'),
    // the narrow bridge that holds the two lobes; above and below it the ground shows through
    ink(smooth(P([[-20, -30], [0, -40], [20, -30], [18, 30], [0, 40], [-18, 30]])), INK.cuero),
    lobe(1),
    lobe(-1),
    ink(brush(P([[-22, -8], [0, 2], [22, -8]]), [6 * scale, 6 * scale], 12), INK.siena),
  ].join("");
}
