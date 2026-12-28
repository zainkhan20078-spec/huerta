// Seta de ostra: smooth grey fans on short white stems that all grow sideways from one foot. Two
// are turned to show what names the kind at a glance: deep cream gills running down the stem.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";
import { mixed } from "../lib/veg.mjs";

const FOOT = [742, 516];

// narrow where the stem comes in (+y), spreading to a lobed, wavy margin
const FAN = [
  [0, 1.08], [0.24, 0.84], [0.64, 0.56], [0.96, 0.14], [1.02, -0.34], [0.82, -0.7], [0.54, -0.72, 1], [0.38, -1], [0.02, -1.02],
  [-0.3, -0.86, 1], [-0.52, -0.98], [-0.86, -0.72], [-1.04, -0.28], [-0.92, 0.2], [-0.6, 0.6], [-0.24, 0.86],
];

const art = {
  ground: INK.cobalto,
  draw(r) {
    // [centre of the fan, half width, half height, depth of grey, showing its gills?], back first
    const caps = [
      [[730, 112], 122, 98, 0.5, false],
      [[526, 140], 152, 114, 0.4, false],
      [[806, 270], 108, 92, 0.44, false],
      [[446, 292], 134, 96, 0.46, true],
      [[656, 252], 148, 110, 0.32, false],
      [[566, 420], 122, 84, 0.4, true],
    ];
    return [...caps.map((c, i) => cap(r, i, ...c)), foot(r)].join("");
  },
};

export default art;

function cap(r, i, [cx, cy], rx, ry, grey, turned) {
  // local +y looks back to the foot
  const lean = (Math.atan2(FOOT[1] - cy, FOOT[0] - cx) * 180) / Math.PI - 90;
  const P = (pts) => place(pts, [cx, cy], lean);
  const shape = (f, dx = 0, dy = 0) => smooth(P(FAN.map(([x, y, c]) => [x * rx * f + dx, y * ry * f + dy, c])));
  const [neck] = P([[0, ry * 0.92]]);
  const bend = [(neck[0] + FOOT[0]) / 2 + 16, (neck[1] + FOOT[1]) / 2 - 10];
  const stem = ink(brush([FOOT, bend, [neck[0], neck[1]]], [44, 40], 30), INK.cream) + ink(brush([FOOT, bend, [neck[0], neck[1]]].map(([x, y]) => [x + 8, y + 10]), [12, 8], 30), INK.arcilla);
  const top = shape(1);

  if (turned) {
    // every gill starts near the margin and dives into the stem
    let gills = "";
    let shadows = "";
    for (let k = -11; k <= 11; k++) {
      const u = k / 11;
      const [from] = P([[u * rx * 0.96, -ry * 0.8 + u * u * ry * 0.7]]);
      const [mid] = P([[u * rx * 0.44, ry * 0.3]]);
      const line = brush([from, mid, [neck[0] + k, neck[1] + 4]], [8, 1.6], 16);
      if (k % 2) gills += line;
      else shadows += line;
    }
    return [
      stem,
      mixed(shape(1.09, 2, -6), INK.cream, INK.indigo, grey + 0.16),
      ink(top, INK.cream),
      inside(`oyster-gills-${i}`, top, ink(shadows, INK.canela, 'opacity="0.85"') + ink(gills, INK.arcilla)),
      // the stem carries on up under the gills, splitting away into them
      ink([-0.16, 0, 0.14].map((u) => brush([neck, P([[u * rx * 0.3, ry * 0.56]])[0], P([[u * rx, ry * 0.04 + Math.abs(u) * ry]])[0]], [u ? 22 : 30, 2], 20)).join(""), INK.cream),
    ].join("");
  }
  return [
    stem,
    // the gills just showing under the margin
    ink(shape(0.99, 5, 22), INK.cream),
    mixed(top, INK.cream, INK.indigo, grey + 0.2),
    inside(
      `oyster-${i}`,
      top,
      mixed(shape(0.95, -12, -12), INK.cream, INK.indigo, grey) +
        // silky fibres drawing down into the stem, darker there
        ink([-0.5, -0.17, 0.17, 0.5].map((u) => brush(P([[u * rx * 1.1, -ry * 0.34], [u * rx * 0.6, ry * 0.3], [u * rx * 0.16, ry * 0.94]]), [2, 12], 16)).join(""), INK.indigo, 'opacity="0.26"') +
        ink(dots(r, 16, [cx - rx, cy - ry, cx, cy - ry * 0.2], [1.8, 3]), INK.lavanda),
    ),
    // the pale curled lip
    ink(brush(P([[-rx * 0.94, -ry * 0.28], [-rx * 0.66, -ry * 0.74], [-rx * 0.3, -ry * 0.82], [rx * 0.2, -ry * 0.94], [rx * 0.54, -ry * 0.68], [rx * 0.9, -ry * 0.44]]), (t) => 12 * Math.sin(Math.PI * t) + 1, 50), INK.paper),
  ].join("");
}

/** The knot they all grow from, with a few crumbs of straw. */
function foot(r) {
  const [x, y] = FOOT;
  let straw = "";
  for (let i = 0; i < 16; i++) {
    const a = -0.4 + r() * 3.9;
    straw += brush([[x + (r() - 0.5) * 70, y + 14 + r() * 22], [x + Math.cos(a) * (60 + r() * 40), y + 30 + Math.sin(a) * 40]], [8, 2], 6);
  }
  return [
    ink(straw, INK.arcilla),
    ink(smooth([[x - 54, y - 14], [x - 8, y - 40], [x + 50, y - 22], [x + 74, y + 24], [x + 44, y + 40], [x + 20, y + 62], [x - 8, y + 36], [x - 46, y + 42], [x - 36, y + 14]]), INK.cream),
    ink(brush([[x - 34, y + 12], [x + 4, y + 26], [x + 52, y + 16]], (t) => 15 * Math.sin(Math.PI * t) + 1, 20), INK.arcilla),
    ink(dots(r, 18, [x - 34, y + 4, x + 60, y + 40], [2, 3.6]), INK.canela),
  ].join("");
}
