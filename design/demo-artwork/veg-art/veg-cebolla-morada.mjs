// Cebolla morada: a glossy purple globe and two thick slices, whose rings are each edged in
// purple. The bronze onion is shown cut from top to root; this one is cut across.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { mixed } from "../veg-lib.mjs";

const art = {
  ground: INK.salvia,
  draw(r) {
    const [x, y] = [512, 226];
    const at = (pts) => pts.map(([px, py, c]) => [x + px, y + py, c]);
    const BODY = [
      [-22, -150], [22, -150], [62, -130], [134, -96], [180, -28], [182, 48], [144, 118], [74, 152], [0, 158],
      [-78, 150], [-148, 112], [-184, 44], [-180, -32], [-134, -100], [-60, -132],
    ];
    const body = smooth(at(BODY));
    const lit = smooth(at(BODY.map(([px, py]) => [px * 0.92 - 16, py * 0.92 - 10])));
    const meridians = [-156, -96, -40, 22, 84, 140]
      .map((bulge) => brush(at([[bulge * 0.08, -150], [bulge * 0.66, -96], [bulge, 2], [bulge * 0.76, 100], [bulge * 0.14, 158]]), (t) => 1 + 7 * Math.sin(Math.PI * t), 32));

    return [
      roots(r, x, y + 152),
      mixed(body, INK.vino, INK.violeta, 0.2),
      inside(
        "morada",
        body,
        mixed(lit, INK.carmin, INK.violeta, 0.55) +
          ink(meridians.join(""), INK.ciruela, 'opacity="0.85"') +
          ink([-124, -62, 4].map((bulge) => brush(at([[bulge * 0.3, -122], [bulge * 0.8, -40], [bulge * 0.86, 56], [bulge * 0.5, 120]]), (t) => 8 * Math.sin(Math.PI * t), 24)).join(""), INK.violeta) +
          ink(glint(r, x, y, 180, 154, { from: 172, to: 246, at: 0.74, count: 52 }), INK.lila) +
          ink(dots(r, 80, [x - 180, y - 140, x + 180, y + 160], [1.6, 3], (px, py) => Math.max(0, (px - x) / 180 + (py - y) / 160 - 0.1)), INK.ciruela),
      ),
      // the dry, papery neck
      ink(smooth(at([[-30, -140], [-18, -178], [-40, -222, 1], [-10, -198], [2, -244, 1], [16, -196], [48, -218, 1], [30, -174], [34, -142]])), INK.cuero),
      ink(brush(at([[-8, -144], [-8, -178], [-30, -214]]), [7, 2]) + brush(at([[6, -146], [6, -188], [2, -232]]), [7, 2]) + brush(at([[18, -144], [20, -176], [40, -208]]), [7, 2]), INK.nogal),
      slice(r, "back", 764, 366, 112, 100),
      slice(r, "front", 638, 466, 152, 118),
    ].join("");
  },
};

export default art;

function roots(r, x, y) {
  let d = "";
  for (let i = 0; i < 18; i++) {
    const u = i / 17 - 0.5;
    const len = 26 + r() * 30;
    d += brush([[x + u * 60, y], [x + u * 90 + (r() - 0.5) * 16, y + len * 0.55], [x + u * 128 + (r() - 0.5) * 30, y + len]], [6, 1.4], 8);
  }
  return ink(d, INK.arcilla);
}

/** A thick slice: purple skin, then white rings each with a purple rim. */
function slice(r, id, cx, cy, rx, ry) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, rx * f, ry * f, { count: 12, jitter: 0.016, r }));
  return [
    ink(ring(1, 10, 22), INK.ciruela),
    mixed(ring(1), INK.carmin, INK.violeta, 0.55),
    ...[0.88, 0.69, 0.5, 0.31].map((f) => ink(ring(f), INK.paper) + (f < 0.88 ? "" : "") + ink(ring(f - 0.105), INK.lavanda) + mixed(ring(f - 0.135), INK.carmin, INK.violeta, 0.55)),
    ink(ring(0.14), INK.paper),
    ink(ring(0.06), INK.lila),
  ].join("");
}
