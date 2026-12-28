// Almendra largueta, toasted and salted: long slim almonds (the Marcona is broad
// and flat) tumbling from a grocer's paper cone.
import { INK } from "../lib/inks.mjs";
import { paperCone } from "../lib/pantry.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const NUT = [[0, -104, 1], [20, -76], [40, -34], [46, 16], [38, 62], [18, 90], [-6, 96], [-30, 80], [-44, 40], [-42, -8], [-28, -56]];

const art = {
  ground: INK.cobalto,
  draw(r) {
    const cone = paperCone(r, "cone", 628, 268, 164, 64, [742, 650], INK.coral);
    const inCone = [[520, 236, -40], [590, 196, 6], [668, 190, 38], [742, 232, 70], [556, 268, -76], [640, 252, -18], [716, 272, 24], [604, 290, 84]];
    const loose = [[436, 104, -52], [560, 62, 20], [704, 80, -30], [470, 210, 62], [800, 140, 44]];
    return [
      cone.back,
      ...inCone.map(([x, y, a], i) => almond(r, `in${i}`, [x, y], a, 0.94)),
      cone.front,
      ...loose.map(([x, y, a], i) => almond(r, `out${i}`, [x, y], a, 0.94)),
      almond(r, "fallen", [556, 484], -68, 0.9),
    ].join("");
  },
};

export default art;

function almond(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(NUT));
  const lines = [-22, 0, 22].map((x) => brush(P([[x * 0.08, -90], [x * 0.9, -30], [x, 24], [x * 0.6, 76]]), (t) => 5.5 * Math.sin(Math.PI * t), 20)).join("");
  const box = [at[0] - 80, at[1] - 90, at[0] + 80, at[1] + 90];
  return [
    ink(smooth(P(NUT.map(([x, y, c]) => [x + 9, y + 14, c]))), INK.key, 'opacity="0.35"'),
    ink(body, INK.nogal),
    inside(
      `alm-${id}`,
      body,
      ink(smooth(P(NUT.map(([x, y, c]) => [x * 0.9 - 8, y * 0.93 - 6, c]))), INK.siena) +
        ink(smooth(P([[0, -92, 1], [-24, -44], [-30, 10], [-20, 50], [-4, 20], [0, -40]])), INK.cuero) +
        ink(lines, INK.nogal) +
        // flakes of salt
        ink(dots(r, 14, box, [2.4, 4.4]), INK.paper),
    ),
  ].join("");
}
