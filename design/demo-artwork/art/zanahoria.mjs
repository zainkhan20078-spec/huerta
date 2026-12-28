// Zanahoria: three long tapering roots, ringed across, with feathery tops: the
// only fine-cut foliage in the grid.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [
      fronds(r, [468, 168], [[[382, 120], [292, 98], [206, 116]], [[404, 92], [350, 36], [270, 6]], [[456, 90], [446, 30], [400, -24]]]),
      fronds(r, [574, 148], [[[548, 82], [520, 28], [520, -40]], [[600, 72], [624, 12], [690, -30]], [[642, 100], [704, 62], [792, 62]]]),
      root(r, "c", [[590, 164], [668, 250], [736, 330], [830, 404]], 108),
      root(r, "a", [[462, 180], [520, 290], [556, 414], [566, 548]], 120),
      root(r, "b", [[536, 156], [622, 278], [674, 404], [760, 566]], 132),
      // the twine holding them
      ink(brush([[428, 196], [512, 204], [580, 190], [642, 166]], [15, 15]) + brush([[436, 220], [520, 228], [592, 214], [652, 192]], [11, 11]), INK.paja),
    ].join("");
  },
};

export default art;

/**
 * Carrot tops are lace: each stalk carries side sprigs, and each sprig a spray of
 * tiny forked leaflets, none at quite the same angle.
 */
function fronds(r, from, stalks) {
  const inks = [INK.verde, INK.hoja, INK.verde, INK.olivo];
  const shapes = ["", "", "", ""];
  let ribs = "";
  const turn = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  const spray = (at, dir, size, k) => {
    for (const a of [-0.85, -0.3, 0.25, 0.8]) {
      const d = turn(dir, a + (r() - 0.5) * 0.35);
      const len = size * (0.65 + r() * 0.6) * (Math.abs(a) > 0.5 ? 0.82 : 1);
      shapes[k % 4] += brush([at, [at[0] + d[0] * len * 0.55, at[1] + d[1] * len * 0.55], [at[0] + d[0] * len, at[1] + d[1] * len]], (t) => 3 + 11 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.1)) * (t > 0.3 ? 1 : 0.4), 8);
    }
  };
  for (const [i, path] of stalks.entries()) {
    const points = [from, ...path];
    ribs += brush(points, [13, 3], 40);
    for (const [j, p] of spine(points, 40).filter((q) => q.t > 0.3 && Math.round(q.t * 40) % 5 === 0).entries()) {
      for (const side of [1, -1]) {
        const dir = turn([p.tx, p.ty], side * (0.8 + r() * 0.35));
        const len = 34 + 30 * Math.sin(Math.PI * Math.min(1, p.t * 0.9)) + r() * 10;
        const end = [p.x + dir[0] * len, p.y + dir[1] * len];
        ribs += brush([[p.x, p.y], end], [6, 2], 6);
        spray([(p.x + end[0]) / 2, (p.y + end[1]) / 2], dir, 24, i + j);
        spray(end, dir, 30, i + j + (side > 0 ? 1 : 0));
      }
    }
    const tip = spine(points, 20).at(-1);
    spray([tip.x, tip.y], [tip.tx, tip.ty], 36, i);
  }
  return inks.map((colour, k) => ink(shapes[k], colour)).join("") + ink(ribs, INK.olivo);
}

function root(r, id, line, width) {
  const points = spine(line, 60);
  const half = (t) => (width / 2) * Math.min(1, 0.62 + t * 5) * Math.pow(1 - t * 0.94, 0.8);
  const shape = brush(line, (t) => half(t) * 2, 60);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);

  let rings = "";
  for (let i = 5; i < 56; i += 4 + Math.floor(r() * 3)) {
    const p = points[i];
    const h = half(p.t);
    const side = r() > 0.4 ? 1 : -1;
    const from = [p.x - p.ty * h * side, p.y + p.tx * h * side];
    const reach = 0.5 + r() * 0.7;
    rings += brush([from, [from[0] + p.ty * h * reach * side * 0.6 + p.tx * 5, from[1] - p.tx * h * reach * side * 0.6 + p.ty * 5], [from[0] + p.ty * h * reach * side * 1.2, from[1] - p.tx * h * reach * side * 1.2]], [8, 1], 10);
  }

  return [
    ink(shape, INK.teja),
    inside(
      `carrot-${id}`,
      shape,
      ink(brush(line.map(([x, y]) => [x - 20, y + 10]), (t) => half(t) * 1.8, 60), INK.naranja) +
        ink(brush(line.map(([x, y]) => [x - width * 0.2, y + width * 0.09]), (t) => half(t) * 0.34, 60), INK.oro) +
        ink(rings, INK.teja) +
        ink(dots(r, 34, [Math.min(...xs) - 40, Math.min(...ys) - 20, Math.max(...xs) + 40, Math.max(...ys) + 20], [1.8, 3]), INK.ladrillo),
    ),
  ].join("");
}
