// Jengibre: a branching hand of pale, plump knobs banded with fine scale rings, pink at the young
// tips, and a slice showing straw-yellow fibrous flesh.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth } from "../lib/shapes.mjs";
import { pip } from "../lib/veg.mjs";

// [spine, width]: the stem of the hand first, then the fingers budding from it
const LIMBS = [
  [[[400, 318], [492, 272], [600, 252], [702, 270], [800, 250]], 124],
  [[[488, 272], [450, 200], [452, 128]], 88],
  [[[566, 258], [562, 166], [610, 76], [606, 40]], 96],
  [[[670, 264], [714, 186], [722, 108]], 90],
  [[[742, 262], [806, 186], [862, 164]], 84],
  [[[636, 260], [660, 336], [628, 388]], 86],
  [[[498, 276], [520, 344], [494, 376]], 72],
];

const art = {
  ground: INK.petroleo,
  draw(r) {
    const limbs = LIMBS.map(([line, w]) => ({ line, w, d: brush(line, (t) => w * (0.86 + 0.2 * Math.sin(Math.PI * Math.min(1, t * 1.1))), 48) }));
    const union = limbs.map((l) => l.d).join("");
    let lit = "";
    let rings = "";
    let buds = "";
    for (const { line, w } of limbs) {
      lit += brush(line.map(([x, y]) => [x - w * 0.11, y - w * 0.13]), (t) => w * 0.7 * (0.86 + 0.2 * Math.sin(Math.PI * t)), 48);
      // scale rings round each finger
      for (let i = 1; i < line.length; i++) {
        const [ax, ay] = line[i - 1];
        const [bx, by] = line[i];
        const len = Math.hypot(bx - ax, by - ay);
        const [ux, uy] = [(bx - ax) / len, (by - ay) / len];
        for (let d = 24; d < len; d += 34 + r() * 14) {
          const [px, py] = [ax + ux * d, ay + uy * d];
          const h = w * 0.5;
          rings += brush([[px + uy * h, py - ux * h], [px + ux * 13, py + uy * 13], [px - uy * h, py + ux * h]], (t) => 7 * Math.sin(Math.PI * t) + 1, 16);
        }
      }
    }
    for (const { line, w } of limbs.slice(1)) {
      const [ax, ay] = line[line.length - 2];
      const [bx, by] = line[line.length - 1];
      const m = Math.hypot(bx - ax, by - ay);
      const [ux, uy] = [(bx - ax) / m, (by - ay) / m];
      const tip = [bx + ux * w * 0.36, by + uy * w * 0.36];
      buds += brush([[tip[0] - ux * 14, tip[1] - uy * 14], [tip[0] + ux * 16, tip[1] + uy * 16]], [w * 0.34, 7], 10);
    }
    return [
      ink(buds, INK.coral),
      ink(union, INK.cuero),
      inside(
        "ginger",
        union,
        ink(lit, INK.arcilla) +
          ink(dots(r, 150, [380, 30, 880, 420], [1.8, 3.2]), INK.canela) +
          ink(rings, INK.cuero) +
          // a freckle of light on the upper side of each knob
          ink(limbs.slice(0, 5).map(({ line, w }) => dots(r, 14, [line[1][0] - w * 0.6, line[1][1] - w * 0.6, line[1][0] + w * 0.1, line[1][1] + w * 0.1], [2, 4])).join(""), INK.paja),
      ),
      slice(r, 660, 478, 104, 88),
    ].join("");
  },
};

export default art;

function slice(r, cx, cy, rx, ry) {
  const face = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, rx * f, ry * f, { count: 12, jitter: 0.04, r }));
  let fibres = "";
  for (let i = 0; i < 30; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 0.54;
    fibres += pip(cx + Math.cos(a) * rx * d, cy + Math.sin(a) * ry * d, 3.4, 3);
  }
  let spokes = "";
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + r() * 0.2;
    spokes += brush([[cx + Math.cos(a) * rx * 0.68, cy + Math.sin(a) * ry * 0.68], [cx + Math.cos(a) * rx * 0.84, cy + Math.sin(a) * ry * 0.84]], [6, 2], 6);
  }
  return [
    ink(face(1, 12, 20), INK.siena),
    ink(face(1), INK.canela),
    ink(face(0.9), INK.paja),
    ink(spokes, INK.arcilla),
    // the ring that divides rind from heart
    ink(face(0.66), INK.arcilla),
    ink(face(0.59), INK.paja),
    ink(fibres, INK.cuero),
  ].join("");
}
