// Cebolla: a bronze globe with a twisted dry neck and a beard of roots; the half
// shows the rings.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    const [x, y] = [486, 238];
    const at = (pts) => pts.map(([px, py, c]) => [x + px, y + py, c]);
    const BODY = [
      [-14, -168], [22, -168], [50, -138], [132, -100], [186, -20], [188, 62], [142, 134], [62, 170], [0, 176],
      [-70, 168], [-146, 130], [-188, 56], [-184, -26], [-128, -104], [-44, -140],
    ];
    const body = smooth(at(BODY));
    const lit = smooth(at(BODY.map(([px, py]) => [px * 0.92 - 18, py * 0.93 - 8])));

    // meridians: every vein of the skin runs from the neck to the root plate
    const meridians = [-164, -108, -52, 10, 72, 130, 170]
      .map((bulge) => brush(at([[bulge * 0.06, -168], [bulge * 0.62, -104], [bulge, 4], [bulge * 0.78, 110], [bulge * 0.14, 176]]), (t) => 1 + 8 * Math.sin(Math.PI * t), 32))
      .join("");

    return [
      roots(r, x, y + 168),
      ink(body, INK.siena),
      inside(
        "onion",
        body,
        ink(lit, INK.ocre) +
          ink(smooth(at([[-10, -160], [-80, -104], [-138, -20], [-130, 70], [-78, 130], [-96, 44], [-92, -34], [-52, -106]])), INK.oro) +
          ink(meridians, INK.siena, 'opacity="0.8"') +
          ink(dots(r, 70, [x - 180, y - 150, x + 180, y + 170], [1.8, 3.4]), INK.cream),
      ),
      // the papery neck, dried and twisted
      ink(smooth(at([[-22, -160], [-10, -196], [-36, -244, 1], [-4, -218], [6, -262, 1], [20, -212], [52, -232, 1], [28, -190], [26, -162]])), INK.canela),
      ink(brush(at([[-4, -162], [-2, -196], [-26, -234]]), [6, 2]) + brush(at([[8, -164], [8, -204], [6, -250]]), [6, 2]) + brush(at([[18, -162], [20, -196], [44, -224]]), [6, 2]), INK.siena),
      cutHalf(r, 660, 446),
    ].join("");
  },
};

export default art;

function roots(r, x, y) {
  let d = "";
  for (let i = 0; i < 26; i++) {
    const u = i / 25 - 0.5;
    const len = 26 + r() * 40;
    d += brush([[x + u * 74, y], [x + u * 108 + (r() - 0.5) * 16, y + len * 0.55], [x + u * 150 + (r() - 0.5) * 34, y + len]], [5.5, 1.2], 8);
  }
  return ink(d, INK.paja);
}

function cutHalf(r, cx, cy) {
  const SHAPE = [[0, -176, 1], [28, -130], [104, -96], [150, -22], [146, 56], [104, 112], [40, 138], [0, 142], [-40, 138], [-104, 112], [-146, 56], [-150, -22], [-104, -96], [-28, -130]];
  const layer = (f, dx = 0, dy = 0) => smooth(SHAPE.map(([x, y, c]) => [cx + dx + x * f, cy + dy + y * f + (1 - f) * 56, c]));
  const fills = [INK.cream, INK.paper, INK.brote, INK.paper, INK.brote, INK.paper, INK.brote];
  return [
    roots(r, cx, cy + 136),
    ink(layer(1, 16, 22), INK.siena),
    ink(layer(1), INK.ocre),
    ink(layer(0.92), fills[0]),
    ...[0.79, 0.65, 0.51, 0.38, 0.25, 0.13].map((f, i) => ink(layer(f + 0.028), INK.oliva) + ink(layer(f), fills[i + 1])),
    ink(smooth([[cx - 34, cy + 134], [cx, cy + 92, 1], [cx + 34, cy + 134]]), INK.canela),
  ].join("");
}
