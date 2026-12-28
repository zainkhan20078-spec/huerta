// Chirivía: ivory, very broad at the shoulder and quickly narrow, ringed, with a sunken crown and
// stubs of celery-like stalk. Crossed loose, where the carrots come tied with their lace.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, oval, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.olivo,
  draw(r) {
    return [
      root(r, "c", [[810, 232], [726, 290], [648, 396], [566, 482], [520, 548]], 108),
      root(r, "b", [[470, 112], [568, 176], [662, 278], [724, 388], [818, 462]], 126),
      root(r, "a", [[712, 76], [630, 148], [534, 236], [440, 270], [346, 330]], 150),
    ].join("");
  },
};

export default art;

function root(r, id, line, width) {
  // the shoulder is the widest part by far; below it the root thins fast to a whip
  const w = (t) => width * Math.min(1, 0.82 + t * 2.4) * Math.pow(Math.max(0, 1 - t * 0.95), 0.92) + 3;
  const body = brush(line, w, 64);
  const points = spine(line, 60);
  const [a, b] = [points[0], points[3]];
  const [ux, uy] = [a.x - b.x, a.y - b.y];
  const m = Math.hypot(ux, uy);
  const out = (d, side = 0) => [a.x + (ux / m) * d - (uy / m) * side, a.y + (uy / m) * d + (ux / m) * side];
  let rings = "";
  for (let i = 4; i < 52; i += 4 + Math.floor(r() * 3)) {
    const p = points[i];
    const h = w(p.t) / 2;
    const side = r() > 0.45 ? 1 : -1;
    const reach = 0.5 + r() * 0.8;
    const at = (s, along) => [p.x - p.ty * h * s + p.tx * along, p.y + p.tx * h * s + p.ty * along];
    rings += brush([at(side * 1.1, 0), at(side * (1 - reach * 0.6), 7), at(side * (1 - reach * 1.2), 2)], [8, 1], 12);
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = [Math.min(...xs) - 90, Math.min(...ys) - 90, Math.max(...xs) + 90, Math.max(...ys) + 90];
  const end = points[points.length - 1];
  const stalks = [[-width * 0.2, -26, 0.8], [width * 0.02, 0, 1], [width * 0.22, 24, 0.86]];
  return [
    // cut leaf stalks, ridged like celery
    ink(stalks.map(([side, bend, len]) => brush([out(-4, side * 0.6), out(44 * len, side), out(92 * len, side + bend)], [30, 19], 20)).join(""), INK.lima),
    ink(stalks.map(([side, bend, len]) => brush([out(-4, side * 0.6 - 4), out(44 * len, side - 4), out(92 * len, side + bend - 3)], [7, 5], 20)).join(""), INK.brote),
    ink(stalks.map(([side, bend, len]) => smooth(oval(...out(94 * len, side + bend), 9, 9, { count: 7, r }))).join(""), INK.brote),
    ink(brush([[end.x - end.tx * 10, end.y - end.ty * 10], [end.x + end.tx * 34, end.y + end.ty * 26], [end.x + end.tx * 62, end.y + end.ty * 62]], [9, 2], 14), INK.arcilla),
    ink(body, INK.arcilla),
    inside(
      `parsnip-${id}`,
      body,
      ink(brush(line.map(([x, y]) => [x - width * 0.08, y - width * 0.13]), (t) => w(t) * 0.8, 64), INK.cream) +
        ink(brush(line.map(([x, y]) => [x - width * 0.14, y - width * 0.23]), (t) => w(t) * 0.24, 64), INK.paper) +
        ink(rings, INK.canela) +
        ink(dots(r, 60, box, [1.8, 3.2]), INK.canela, 'opacity="0.9"'),
    ),
    // the sunken crown
    ink(smooth(oval(...out(-2), width * 0.13, width * 0.38, { count: 10, rot: (Math.atan2(uy, ux) * 180) / Math.PI, jitter: 0.1, r })), INK.canela),
    ink(stalks.map(([side]) => brush([out(-6, side * 0.6), out(20, side * 0.8)], [27, 25], 8)).join(""), INK.lima),
    feather(r, out(92, width * 0.02), Math.atan2(uy, ux)),
  ].join("");
}

/** A couple of young leaflets left on one stalk. */
function feather(r, [x, y], a) {
  return [-0.7, 0.1, 0.8]
    .map((turn) => {
      const d = a + turn + (r() - 0.5) * 0.2;
      const mid = [x + Math.cos(d) * 26, y + Math.sin(d) * 26];
      const tip = [x + Math.cos(d) * 58, y + Math.sin(d) * 58];
      const half = (t) => 17 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.8))), 0.7);
      return ink(leaf([[x, y], mid, tip], half, { steps: 30, teeth: 5, toothCount: 7 }).d, INK.lima);
    })
    .join("");
}
