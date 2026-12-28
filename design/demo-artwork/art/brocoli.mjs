// Brócoli: a dome of bud clusters on a thick branching stalk. The knobbled
// outline is unlike any other shape in the grid.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, poly, smooth } from "../lib/shapes.mjs";

// [x, y, radius], painted from the back of the dome to the front
const CLUSTERS = [
  [408, 218, 98], [520, 122, 116], [668, 134, 112], [768, 248, 102], [448, 318, 70], [742, 344, 74], [566, 222, 130], [672, 262, 104],
];

const art = {
  ground: INK.cielo,
  draw(r) {
    return [stalk(r), ...CLUSTERS.map((c, i) => cluster(r, i, c)), cluster(r, "low", [586, 324, 66])].join("");
  },
};

export default art;

/** A scalloped outline: many small round bumps round a circle. */
function scallop(r, cx, cy, radius, bumps) {
  const pts = [];
  for (let i = 0; i < bumps; i++) {
    const a = (i / bumps) * Math.PI * 2;
    const a2 = ((i + 0.5) / bumps) * Math.PI * 2;
    const j = 0.94 + r() * 0.1;
    pts.push([cx + Math.cos(a) * radius * 0.88, cy + Math.sin(a) * radius * 0.86, 1]);
    pts.push([cx + Math.cos(a2) * radius * 1.08 * j, cy + Math.sin(a2) * radius * 1.04 * j]);
  }
  return smooth(pts, { k: 0.24 });
}

function cluster(r, i, [cx, cy, radius]) {
  const shape = scallop(r, cx, cy, radius, Math.round(radius / 8));
  const box = [cx - radius, cy - radius, cx + radius, cy + radius];
  const from = (x, y, dx, dy, reach) => Math.max(0, 1 - Math.hypot(x - cx - dx, y - cy - dy) / reach);
  return [
    ink(shape, INK.umbria),
    inside(
      `floret-${i}`,
      shape,
      ink(scallop(r, cx - radius * 0.12, cy - radius * 0.16, radius * 0.9, Math.round(radius / 9)), INK.verde) +
        // the individual flower buds
        ink(dots(r, Math.round(radius * 1.5), box, [3.4, 6.4], (x, y) => from(x, y, -radius * 0.18, -radius * 0.22, radius)), INK.hoja) +
        ink(dots(r, Math.round(radius * 0.7), box, [2.6, 5], (x, y) => from(x, y, -radius * 0.34, -radius * 0.4, radius * 0.72)), INK.olivo) +
        ink(dots(r, Math.round(radius * 0.3), box, [2.2, 4], (x, y) => from(x, y, -radius * 0.42, -radius * 0.48, radius * 0.55)), INK.lima) +
        ink(dots(r, Math.round(radius * 0.5), box, [2.5, 5]), INK.bosque),
    ),
  ].join("");
}

function stalk(r) {
  // short and thick, forking into the crown
  const trunk = poly([[506, 640], [522, 500], [502, 438], [436, 384], [410, 330], [478, 322], [552, 380], [568, 300], [632, 296], [650, 388], [726, 322], [790, 340], [716, 430], [700, 500], [724, 640]]);
  return [
    ink(trunk, INK.lima),
    inside(
      "stalk",
      trunk,
      ink(brush([[700, 660], [672, 510], [704, 420], [770, 328]], [84, 30]), INK.oliva) +
        ink(brush([[540, 660], [556, 500], [522, 420], [448, 344]], [36, 10]) + brush([[604, 660], [608, 480], [598, 330]], [18, 6]) + brush([[610, 520], [646, 420], [690, 360]], [13, 4]), INK.brote) +
        ink(dots(r, 55, [420, 320, 780, 600], [1.8, 3.4]), INK.olivo),
    ),
  ].join("");
}
