// Pepino: straight, round-ended, warty, paling into stripes at the blossom end, with a fan of
// thin juicy slices. No flower and no flecks: those belong to the courgette.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth, spine } from "../lib/shapes.mjs";
import { pip } from "../lib/veg.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    return [
      cucumber(r, "b", [[792, 104], [694, 190], [610, 296], [532, 372]], 112),
      cucumber(r, "a", [[726, 52], [614, 90], [494, 156], [372, 258]], 128),
      slice(r, 0, 724, 376, 80),
      slice(r, 1, 678, 448, 88),
      slice(r, 2, 606, 502, 96),
    ].join("");
  },
};

export default art;

function cucumber(r, id, line, width) {
  // nearly parallel-sided, with blunt rounded ends
  const w = (t) => width * Math.min(1, 0.68 + t * 2.4, 0.66 + (1 - t) * 2.6);
  const body = brush(line, w, 64);
  const points = spine(line, 60);
  let warts = "";
  let spines = "";
  for (let i = 3; i < 58; i += 3) {
    const p = points[i];
    const h = w(p.t) / 2;
    const side = (((i / 3) % 3) - 1) * 0.58 + (r() - 0.5) * 0.26;
    const [x, y] = [p.x - p.ty * h * side, p.y + p.tx * h * side];
    warts += pip(x + 2.5, y + 3, 7.5, 6);
    spines += pip(x, y, 4, 3.2);
  }
  // pale ribs that come up from the blossom end and fade
  const stripes = [-0.3, 0.02, 0.32]
    .map((side) => {
      const run = points.slice(34).filter((_, i) => i % 6 === 0).map((p) => [p.x - p.ty * w(p.t) * side, p.y + p.tx * w(p.t) * side]);
      return brush(run, (t) => 2 + 12 * t * (1 - t * 0.35), 30);
    })
    .join("");
  const end = points[points.length - 1];
  const tip = [end.x + end.tx * w(1) * 0.42, end.y + end.ty * w(1) * 0.42];
  return [
    ink(body, INK.bosque),
    inside(
      `cucumber-${id}`,
      body,
      ink(brush(line.map(([x, y]) => [x - width * 0.09, y - width * 0.14]), (t) => w(t) * 0.78, 64), INK.verde) +
        ink(brush(line.map(([x, y]) => [x - width * 0.15, y - width * 0.24]), (t) => w(t) * 0.26, 64), INK.hoja) +
        ink(stripes, INK.lima) +
        ink(warts, INK.bosque) +
        ink(spines, INK.brote),
    ),
    // the little dry scar of the blossom, and the cut stalk at the other end
    ink(smooth(oval(tip[0], tip[1], 11, 11, { count: 7, jitter: 0.25, r })), INK.arcilla),
    ink(brush([line[0], [line[0][0] + (line[0][0] - line[1][0]) * 0.44, line[0][1] + (line[0][1] - line[1][1]) * 0.44]], [30, 17], 12), INK.oliva),
  ].join("");
}

/** A thin round: dark skin, glassy wall, three seed pockets meeting in the middle. */
function slice(r, i, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.9, { count: 12, jitter: 0.014, r }));
  let pockets = "";
  let seeds = "";
  for (let k = 0; k < 3; k++) {
    const a = -1.4 + (k * Math.PI * 2) / 3;
    const at = (turn, f) => [cx + Math.cos(a + turn) * R * f, cy + Math.sin(a + turn) * R * f * 0.9];
    pockets += smooth([at(0, 0.05), at(-0.66, 0.36), at(-0.42, 0.62), at(0, 0.56, 1), at(0.42, 0.62), at(0.66, 0.36)]);
    for (let j = 0; j < 5; j++) {
      const [x, y] = at((j - 2) * 0.22, 0.4 + (j % 2) * 0.1);
      seeds += pip(x, y, 8, 5, ((a + (j - 2) * 0.22) * 180) / Math.PI);
    }
  }
  return [
    ink(ring(1, 8, 14), INK.umbria),
    ink(ring(1), INK.verde),
    ink(ring(0.9), INK.lima),
    ink(ring(0.82), INK.brote),
    ink(pockets, INK.salvia),
    ink(seeds, INK.paper),
  ].join("");
}
