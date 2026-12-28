// Chalota: small long bulbs that grow joined at the root, copper-pink under a thin skin. Cut
// open, one shows two hearts side by side, which no onion has.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, place, smooth } from "../lib/shapes.mjs";
import { lifted, mixed, plated } from "../lib/veg.mjs";

// neck up, fatter towards the foot, one side a little flat
const BULB = [
  [-4, -168, 1], [18, -128], [52, -72], [74, -4], [72, 62], [48, 108], [10, 126], [-34, 118], [-64, 80], [-68, 14], [-48, -62], [-22, -122],
];

const art = {
  ground: INK.cielo,
  draw(r) {
    return [
      bulb(r, "c", [748, 222], 26, 1.02),
      bulb(r, "a", [494, 232], -32, 1.06),
      bulb(r, "b", [622, 196], -2, 1.2),
      // the shared foot
      ink(smooth([[560, 326], [610, 312], [668, 322], [690, 344], [640, 362], [578, 354]]), INK.siena),
      roots(r, 628, 350),
      halved(r, [662, 466], 76),
    ].join("");
  },
};

export default art;

function roots(r, x, y) {
  let d = "";
  for (let i = 0; i < 17; i++) {
    const u = i / 16 - 0.5;
    const len = 20 + r() * 34;
    d += brush([[x + u * 80, y], [x + u * 110 + (r() - 0.5) * 14, y + len * 0.55], [x + u * 144 + (r() - 0.5) * 26, y + len]], [6, 1.4], 8);
  }
  return ink(d, INK.cuero);
}

function bulb(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(BULB));
  const lines = [-52, -18, 18, 50]
    .map((x) => brush(P([[x * 0.05 - 4, -154], [x * 0.7, -62], [x, 28], [x * 0.55, 112]]), (t) => 7 * Math.sin(Math.PI * t) + 0.6, 30))
    .join("");
  return [
    plated(
      `shallot-${id}`,
      body,
      INK.siena,
      // coppery pink: coral printed thinly over the leather brown
      mixed(smooth(P(lifted(BULB, 0.87, 0.95, -10, -4))), INK.cuero, INK.coral, 0.45) +
        ink(smooth(P(lifted(BULB, 0.46, 0.8, -18, -10))), INK.rosa, 'opacity="0.55"') +
        ink(lines, INK.siena, 'opacity="0.9"') +
        ink(glint(r, at[0], at[1], 70 * scale, 120 * scale, { from: 150, to: 236, at: 0.66, band: 0.1, count: 28, size: 4.4, rot }), INK.rosa) +
        ink(dots(r, 26, [at[0] - 90, at[1] - 140, at[0] + 90, at[1] + 140], [1.8, 3]), INK.cream),
    ),
    // the dry tip
    ink(brush(P([[-4, -150], [-10, -186], [6, -206]]), [17, 3]) + brush(P([[-2, -148], [8, -182], [-8, -200]]), [10, 2]), INK.cuero),
  ].join("");
}

/** A bulb cut top to root: two long hearts side by side, their layers rising to one neck. */
function halved(r, at, rot) {
  const P = (pts) => place(pts, at, rot, 1.12);
  const outline = smooth(P(lifted(BULB, 0.86)));
  // each heart is a long teardrop from the root plate to the neck
  const heart = (side, s) => {
    const w = 30 * s;
    const x = side * 26;
    return smooth(P([[side * 6, -108 + (1 - s) * 90, 1], [x + w * 0.9, -30 + (1 - s) * 40], [x + w * 1.05, 46], [x, 100 - (1 - s) * 40], [x - w * 1.05, 46], [x - w * 0.9, -30 + (1 - s) * 40]]));
  };
  const layers = (side) => ink(heart(side, 1), INK.lila) + ink(heart(side, 0.82), INK.paper) + ink(heart(side, 0.58), INK.lila) + ink(heart(side, 0.4), INK.paper);
  return [
    ink(smooth(place(BULB, [at[0] + 10, at[1] + 18], rot, 1.12)), INK.siena),
    ink(smooth(P(BULB)), INK.cuero),
    ink(outline, INK.paper),
    inside("halved", outline, layers(-1) + layers(1) + ink(brush(P([[0, 112], [0, 40], [0, -96]]), [13, 3]), INK.brote)),
    ink(brush(P([[-30, 104], [-2, 118], [26, 104]]), [17, 15]), INK.canela),
    ink(brush(P([[-4, -166], [-12, -196], [4, -214]]), [13, 3]), INK.cuero),
  ].join("");
}
