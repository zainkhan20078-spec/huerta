// Jalapeño: short, fat and blunt-nosed, very dark and waxy, scored with the tan cork lines that
// no other pepper carries. One ripe red one, and a ring cut across the seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth, spine } from "../lib/shapes.mjs";
import { pip, stalk } from "../veg-lib.mjs";

const GREEN = [INK.umbria, INK.verde, INK.hoja, INK.lima];
const RED = [INK.granate, INK.carmin, INK.rojo, INK.rosa];

const art = {
  ground: INK.rosa,
  draw(r) {
    return [
      chilli(r, "red", [[758, 216], [764, 308], [744, 394], [704, 470]], 124, RED, 3),
      chilli(r, "b", [[706, 76], [678, 180], [630, 272], [556, 346]], 140, GREEN, 9),
      chilli(r, "a", [[600, 64], [520, 118], [452, 208], [364, 262]], 148, GREEN, 12),
      ring(r, 582, 484, 100),
    ].join("");
  },
};

export default art;

function chilli(r, id, line, width, [shade, skin, light, shine], scars) {
  // shoulders, straight sides and a rounded end
  const w = (t) => width * Math.min(1, 0.72 + t * 2.6) * (t > 0.66 ? Math.sqrt(Math.max(0.14, 1 - Math.pow((t - 0.66) / 0.37, 2))) : 1) * (1 - t * 0.1);
  const body = brush(line, w, 64);
  const shifted = (k) => line.map(([x, y]) => [x - width * k * 0.7, y - width * k]);
  const points = spine(line, 60);
  let cork = "";
  for (let i = 0; i < scars; i++) {
    const p = points[3 + Math.floor(r() * 34)];
    const side = (r() - 0.5) * w(p.t) * 0.64;
    const [x, y] = [p.x - p.ty * side, p.y + p.tx * side];
    const len = 18 + r() * 32;
    // the lines run along the fruit, broken, never across it
    cork += brush([[x, y], [x + p.tx * len * 0.5 + (r() - 0.5) * 7, y + p.ty * len * 0.5 + (r() - 0.5) * 7], [x + p.tx * len, y + p.ty * len]], [6, 3.5], 10);
  }
  const [a, b] = [points[0], points[3]];
  const [ux, uy] = [a.x - b.x, a.y - b.y];
  const m = Math.hypot(ux, uy);
  const out = (d, side = 0) => [a.x + (ux / m) * d - (uy / m) * side, a.y + (uy / m) * d + (ux / m) * side];
  return [
    ink(body, shade),
    inside(
      `jalapeno-${id}`,
      body,
      ink(brush(shifted(0.1), (t) => w(t) * 0.84, 64), skin) +
        ink(brush(shifted(0.2).slice(0, 4), (t) => width * 0.24 * Math.sin(Math.PI * (t * 0.82 + 0.1)), 50), light) +
        ink(cork, INK.arcilla) +
        ink(brush(shifted(0.26).slice(0, 3), (t) => 13 * Math.sin(Math.PI * t), 30), shine),
    ),
    ink(brush([out(8, -width * 0.3), out(26), out(8, width * 0.3)], [width * 0.14, width * 0.14]), INK.olivo),
    stalk([out(20), out(54, 2), out(74, 26)], [28, 19], INK.olivo, INK.lima),
  ].join("");
}

/** Across the middle: dark skin, pale green wall, three pale ribs and their seeds. */
function ring(r, cx, cy, R) {
  const circle = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.93, { count: 11, jitter: 0.018, r }));
  let ribs = "";
  let seeds = "";
  for (let i = 0; i < 3; i++) {
    const a = -1.3 + (i * Math.PI * 2) / 3;
    ribs += brush([[cx + Math.cos(a) * R * 0.68, cy + Math.sin(a) * R * 0.62], [cx, cy]], [R * 0.3, R * 0.16]);
    for (let k = 0; k < 7; k++) {
      const s = a + (k - 3) * 0.16;
      const d = R * (0.2 + (k % 3) * 0.13);
      seeds += pip(cx + Math.cos(s) * d, cy + Math.sin(s) * d * 0.93, 8, 7, k * 40);
    }
  }
  return [
    ink(circle(1, 10, 18), INK.umbria),
    ink(circle(1), INK.verde),
    ink(circle(0.86), INK.brote),
    ink(circle(0.6), INK.salvia),
    ink(ribs, INK.paper),
    ink(seeds, INK.paja),
  ].join("");
}
