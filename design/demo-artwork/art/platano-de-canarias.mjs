// Plátano de Canarias: a short, strongly curved hand joined at the crown, freckled
// brown, which is how the island banana is told from any other.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, lerp, poly, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.ladrillo,
  draw(r) {
    const fingers = [
      [[692, 56], [546, 16], [380, 70], [300, 236]],
      [[702, 74], [574, 108], [426, 214], [344, 372]],
      [[714, 88], [650, 214], [532, 356], [394, 442]],
      [[730, 92], [770, 262], [708, 444], [548, 540]],
    ];
    return [
      ...fingers.map((line, i) => banana(r, `finger${i}`, line, 108 + i * 5)),
      // the crown: each finger's neck runs into one knuckle of cut stalk
      ...fingers.map((line) => ink(brush([[line[0][0] + 26, line[0][1] - 18], line[0], [lerp(line[0][0], line[1][0], 0.34), lerp(line[0][1], line[1][1], 0.34)]], [50, 30], 20), INK.oliva)),
      ink(smooth([[668, 44], [704, 14], [748, 18], [782, 48], [768, 96], [730, 112], [692, 104], [668, 80]]), INK.olivo),
      ink(smooth([[712, 22], [748, -8], [790, -28], [820, 6], [776, 30], [750, 52]]), INK.olivo),
      ink(dots(r, 9, [690, 40, 764, 96], [2.5, 4.5]), INK.nogal),
      ink(brush([[690, 60], [724, 40], [764, 46]], (t) => 9 * Math.sin(Math.PI * t)), INK.oliva),
    ].join("");
  },
};

export default art;

/** One finger along `line` from crown to tip. */
function banana(r, id, line, width) {
  const points = spine(line, 60);
  // thick almost to the ends, then pinched: a neck at the crown, a blunt tip
  const half = (t) => (width / 2) * Math.min(1, 0.42 + t * 3.2) * Math.min(1, 0.2 + (1 - t) * 3.6);
  const edge = (side, f) => points.map((p) => [p.x - p.ty * half(p.t) * f * side, p.y + p.tx * half(p.t) * f * side]);
  const body = poly([...edge(1, 1), ...edge(-1, 1).reverse()]);
  // the flat faces of the skin: one lit, one in shade
  const lit = poly([...edge(1, 0.34), ...edge(-1, 1).reverse()]);
  const under = poly([...edge(1, 1), ...edge(1, 0.34).reverse()]);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = [Math.min(...xs) - 50, Math.min(...ys) - 50, Math.max(...xs) + 50, Math.max(...ys) + 50];
  const ridge = brush(points.filter((_, i) => i % 10 === 0 && i > 0 && i < 56).map((p) => [p.x + p.ty * half(p.t) * 0.2, p.y - p.tx * half(p.t) * 0.2]), (t) => 9 * Math.sin(Math.PI * t));
  const end = points[points.length - 1];

  return [
    ink(body, INK.ocre),
    inside(
      id,
      body,
      ink(lit, INK.limon) +
        ink(under, INK.oro) +
        ink(ridge, INK.paja) +
        ink(dots(r, 75, box, [1.8, 4.4]), INK.siena) +
        ink(dots(r, 9, box, [4, 8]), INK.siena, 'opacity="0.8"'),
    ),
    ink(brush([[end.x - end.tx * 12, end.y - end.ty * 12], [end.x + end.tx * 4, end.y + end.ty * 4], [end.x + end.tx * 18, end.y + end.ty * 18]], [width * 0.24, 9]), INK.nogal),
  ].join("");
}
