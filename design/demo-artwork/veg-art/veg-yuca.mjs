// Yuca: long tapering roots in a thick brown bark that cracks across, and a round sawn off one to
// show the snow-white flesh, its pinkish inner bark and the woody thread down the middle.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.coral,
  draw(r) {
    return [
      root(r, "b", [[846, 210], [760, 270], [660, 356], [582, 384], [508, 426]], 128),
      root(r, "a", [[824, 40], [704, 100], [582, 168], [480, 254], [348, 306]], 158),
      round(r, 660, 462, 122),
    ].join("");
  },
};

export default art;

function root(r, id, line, width) {
  const w = (t) => width * Math.min(1, 0.86 + t) * Math.pow(Math.max(0, 1 - Math.pow(t, 2.6) * 0.84), 0.85) * (1 + 0.05 * Math.sin(t * 15 + width));
  const body = brush(line, w, 64);
  const points = spine(line, 80);
  let cracks = "";
  let peels = "";
  for (let i = 4; i < 74; i += 4 + Math.floor(r() * 3)) {
    const p = points[i];
    const h = w(p.t) / 2;
    const side = r() > 0.5 ? 1 : -1;
    const at = (s, along) => [p.x - p.ty * h * s + p.tx * along, p.y + p.tx * h * s + p.ty * along];
    // short cracks running across the root, from one edge or the other
    const reach = 0.3 + r() * 0.9;
    cracks += brush([at(side * 1.1, 0), at(side * (1 - reach / 2), 7 * (r() - 0.3)), at(side * (1 - reach), 2)], [10, 1.2], 12);
    peels += brush([at(side * 0.9, 12), at(side * (1 - reach / 2), 17), at(side * (1.05 - reach), 12)], [6, 1.2], 10);
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = [Math.min(...xs) - 90, Math.min(...ys) - 90, Math.max(...xs) + 90, Math.max(...ys) + 90];
  const end = points[points.length - 1];
  return [
    // the thin root it ends in
    ink(brush([[end.x - end.tx * 20, end.y - end.ty * 20], [end.x + end.tx * 30, end.y + end.ty * 30 + 6], [end.x + end.tx * 62, end.y + end.ty * 62 - 2]], [15, 2], 16), INK.nogal),
    ink(body, INK.nogal),
    inside(
      `yuca-${id}`,
      body,
      ink(brush(line.map(([x, y]) => [x - width * 0.09, y - width * 0.14]), (t) => w(t) * 0.76, 64), INK.siena) +
        ink(brush(line.map(([x, y]) => [x - width * 0.16, y - width * 0.25]), (t) => w(t) * 0.26, 64), INK.cuero) +
        ink(cracks, INK.nogal) +
        ink(peels, INK.canela, 'opacity="0.9"') +
        ink(dots(r, 150, box, [1.8, 3.6]), INK.nogal) +
        ink(dots(r, 60, box, [1.6, 2.8]), INK.canela),
    ),
  ].join("");
}

function round(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0, jitter = 0.02) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.94, { count: 14, jitter, r }));
  let rays = "";
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + (r() - 0.5) * 0.12;
    const from = 0.22 + r() * 0.25;
    const to = from + 0.2 + r() * 0.28;
    const at = (f) => [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f * 0.94];
    rays += brush([at(from), at(to)], [6, 1], 6);
  }
  return [
    ink(ring(1, 16, 28), INK.nogal),
    ink(ring(1, 0, 0, 0.035), INK.nogal),
    ink(ring(0.93), INK.rosa),
    ink(ring(0.84), INK.paper),
    ink(rays, INK.cream),
    // the woody core, with the little splits that run out from it
    ink([-2.2, -0.4, 1.3, 2.7].map((a) => brush([[cx, cy], [cx + Math.cos(a) * R * 0.2, cy + Math.sin(a) * R * 0.2]], [9, 1], 8)).join(""), INK.arcilla),
    ink(smooth(oval(cx, cy, R * 0.075, R * 0.07, { count: 8, jitter: 0.2, r })), INK.canela),
  ].join("");
}
