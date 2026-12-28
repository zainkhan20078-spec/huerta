// Pimiento Verde, the long Italian frying pepper: thin-walled, grooved along its length, crooked
// towards a blunt tip. Three of them, so the shape cannot be taken for the blocky red one.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, spine } from "../lib/shapes.mjs";
import { stalk } from "../veg-lib.mjs";

const art = {
  ground: INK.naranja,
  draw(r) {
    return [
      pepper(r, "c", [[806, 232], [788, 330], [714, 416], [686, 494], [630, 542]], 112),
      pepper(r, "b", [[728, 118], [720, 222], [632, 300], [530, 344], [472, 412]], 124),
      pepper(r, "a", [[660, 66], [560, 112], [492, 204], [392, 234], [312, 310]], 136),
    ].join("");
  },
};

export default art;

function pepper(r, id, line, width) {
  // full at the shoulders, narrowing slowly, then quickly to the tip
  const w = (t) => width * Math.min(1, 0.6 + t * 3.4) * Math.pow(Math.max(0, 1 - Math.pow(t, 2.1) * 0.86), 0.9) * (1 + 0.05 * Math.sin(t * 17));
  const shifted = (k) => line.map(([x, y]) => [x - width * k * 0.6, y - width * k]);
  const body = brush(line, w, 64);
  const points = spine(line, 40);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [start, next] = [points[0], points[3]];
  const [ux, uy] = [start.x - next.x, start.y - next.y];
  const m = Math.hypot(ux, uy);
  const out = (d, side = 0) => [start.x + (ux / m) * d - (uy / m) * side, start.y + (uy / m) * d + (ux / m) * side];

  return [
    ink(body, INK.bosque),
    inside(
      `verde-${id}`,
      body,
      ink(brush(shifted(0.13), (t) => w(t) * 0.82, 64), INK.verde) +
        ink(brush(shifted(0.23), (t) => w(t) * 0.3, 64), INK.hoja) +
        // two long furrows, and the shine between them
        ink(brush(shifted(-0.02), (t) => 17 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.05)), 64), INK.bosque) +
        ink(brush(line.map(([x, y]) => [x + width * 0.12, y + width * 0.2]), (t) => 9 * Math.sin(Math.PI * t), 64), INK.umbria) +
        ink(brush(shifted(0.27).slice(0, 4), (t) => 12 * Math.sin(Math.PI * t), 40), INK.lima) +
        ink(dots(r, 26, [Math.min(...xs) - 60, Math.min(...ys) - 60, Math.max(...xs), Math.max(...ys)], [1.8, 3]), INK.lima, 'opacity="0.8"'),
    ),
    // the collar of the calyx and its crooked stalk
    ink(brush([out(8, -width * 0.3), out(20), out(8, width * 0.3)], [width * 0.2, width * 0.2]), INK.olivo),
    stalk([out(16), out(52, 4), out(72, 34)], [33, 21], INK.olivo, INK.lima),
  ].join("");
}
