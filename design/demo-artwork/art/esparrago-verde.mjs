// Espárrago verde: a tied bunch of spears, each with its pointed scales and
// tight purple-tinged tip.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.cielo,
  draw(r) {
    const spears = [
      [[590, 640], [400, 156]], [[748, 640], [806, 150]], [[622, 640], [468, 78]], [[718, 640], [724, 46]], [[656, 640], [556, 40]], [[690, 640], [636, 12]], [[614, 646], [506, 196]], [[708, 646], [768, 214]], [[668, 650], [662, 152]],
    ];
    return [
      ...spears.map(([from, to], i) => spear(r, i, from, to)),
      ink(brush([[574, 456], [660, 482], [752, 452]], () => 58), INK.cobalto),
      ink(brush([[576, 440], [660, 466], [750, 436]], () => 8) + brush([[576, 472], [660, 498], [750, 468]], () => 8), INK.paper),
    ].join("");
  },
};

export default art;

function spear(r, i, [x0, y0], [x1, y1]) {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const len = Math.hypot(dx, dy);
  const [ux, uy] = [dx / len, dy / len];
  const at = (t, off) => [x0 + dx * t - uy * off, y0 + dy * t + ux * off];
  const w = 40;
  const stem = brush([at(0, 0), at(0.5, (r() - 0.5) * 16), at(0.9, 0)], [w + 4, w - 8], 40);
  // the triangular scales
  const scale = (t, side, size) => smooth([[...at(t - 0.05, side * w * 0.56), 1], [...at(t + 0.075 * size, side * w * 0.18), 1], at(t - 0.02, -side * w * 0.14)], { k: 0.2 });
  const tip = [];
  for (let k = 0; k < 4; k++) {
    const t = 0.87 + k * 0.035;
    const side = k % 2 ? 1 : -1;
    const half = w * (0.56 - k * 0.09);
    tip.push(smooth([at(t - 0.05, side * half), [...at(t + 0.085, side * half * 0.18), 1], at(t + 0.02, -side * half * 0.55), at(t - 0.04, -side * half * 0.2)]));
  }
  return [
    ink(brush([at(0, 12), at(0.95, 14)], [w, w - 12], 20), INK.key, 'opacity="0.25"'),
    ink(stem, i % 3 === 0 ? INK.olivo : INK.hoja),
    inside(`spear${i}`, stem, ink(brush([at(0, -w * 0.24), at(0.9, -w * 0.2)], [w * 0.36, w * 0.24], 30), INK.lima) + ink(brush([at(0, w * 0.34), at(0.9, w * 0.3)], [w * 0.3, w * 0.22], 30), INK.verde)),
    ink([0.42, 0.56, 0.7, 0.8].map((t, k) => scale(t + (i % 3) * 0.015, k % 2 ? 1 : -1, 1)).join(""), INK.verde),
    ink(brush([at(0.83, 0), at(0.92, 0), at(1.02, 0)], (t) => (w - 6) * Math.sin(Math.PI * (0.45 + t * 0.55)) + 3, 20), INK.verde),
    ink(tip.join(""), i % 2 ? INK.ciruela : INK.violeta),
    ink(brush([at(0.98, 0), at(1.045, 0)], [9, 2], 6), INK.ciruela),
    ink(brush([at(0.05, -w * 0.3), at(0.4, -w * 0.26)], [5, 2], 10), INK.paper),
  ].join("");
}
