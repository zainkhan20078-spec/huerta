// Endibia: tight white torpedoes with pale yellow tips, two whole and one split.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [chicon(r, "a", [462, 236], -38, 1.04), chicon(r, "b", [586, 268], -20, 1.18), split([708, 330], -4)].join("");
  },
};

export default art;

const HEAD = [[0, -214, 1], [30, -170], [58, -104], [76, -16], [78, 70], [62, 136], [32, 168], [-32, 168], [-62, 136], [-78, 70], [-76, -16], [-58, -104], [-30, -170]];

function chicon(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(HEAD));
  // long leaves wrapped one over another, each edged in yellow at its point
  const leafShape = (pts) => smooth(P(pts));
  const blade = (side, lift) => [[side * 82, 180], [side * 84, 40], [side * 62, -70], [side * (16 + lift), -196, 1], [side * 6, -120], [side * -6, -20], [side * 6, 110], [side * 20, 180]];
  const tip = (side, lift) => [[side * 40, -96], [side * (16 + lift), -196, 1], [side * 6, -122], [side * 4, -74]];
  return [
    ink(smooth(P(HEAD.map(([x, y, c]) => [x + 13, y + 20, c]))), INK.key, 'opacity="0.35"'),
    ink(body, INK.cream),
    inside(
      `chicon-${id}`,
      body,
      ink(leafShape([[-20, -200], [0, -214, 1], [20, -196], [28, -80], [-24, -84]]), INK.limon) +
        ink(leafShape(blade(-1, 6)), INK.paper) + ink(leafShape(tip(-1, 6)), INK.paja) +
        ink(leafShape(blade(1, 2)), INK.cream) + ink(leafShape(tip(1, 2)), INK.limon) +
        ink(brush(P([[60, 170], [62, 30], [40, -90], [14, -170]]), (t) => 24 * (1 - t) + 2), INK.brote) +
        ink(brush(P([[-22, 172], [-4, 60], [-12, -40], [-8, -130]]), [8, 1]) + brush(P([[-52, 160], [-58, 40], [-40, -80]]), [7, 1]) + brush(P([[30, 160], [24, 40], [20, -60]]), [6, 1]), INK.paja),
    ),
    ink(smooth(P([[-30, 160], [30, 160], [22, 186], [-22, 186]])), INK.brote),
    ink(smooth(P([[-20, 178], [20, 178], [16, 190], [-16, 190]])), INK.canela),
  ].join("");
}

function split(at, rot) {
  const P = (pts, f = 1) => place(pts.map(([x, y, c]) => [x * f, y * f + (1 - f) * 130, c]), at, rot, 0.98);
  const layers = [[1, INK.paja], [0.95, INK.cream], [0.82, INK.paja], [0.77, INK.paper], [0.63, INK.paja], [0.58, INK.cream], [0.44, INK.limon], [0.4, INK.paper]];
  return [
    ink(smooth(P(HEAD.map(([x, y, c]) => [x + 16, y + 20, c]))), INK.key, 'opacity="0.35"'),
    ...layers.map(([f, color]) => ink(smooth(P(HEAD, f)), color)),
    // the bitter core
    ink(smooth(P([[0, 26, 1], [24, 96], [30, 160], [-30, 160], [-24, 96]])), INK.brote),
    ink(brush(P([[0, 48], [0, 110], [0, 164]]), [4, 14]), INK.cream),
    ink(smooth(P([[-30, 160], [30, 160], [22, 186], [-22, 186]])), INK.brote),
  ].join("");
}
