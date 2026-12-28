// Cúrcuma fresca: short, slim, knobby fingers, much finer than ginger, with flaking brown-orange
// skin and a fierce orange wherever they are snapped or sliced.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    return [
      // [name, spine, width, side knobs as [where along, which side, length], snapped ends]
      finger(r, "a", [[466, 148], [550, 108], [646, 116]], 78, [[0.4, -1, 1], [0.8, 1, 0.6]], [true, false]),
      finger(r, "b", [[672, 96], [732, 164], [810, 182]], 74, [[0.5, 1, 0.8]], [false, false]),
      finger(r, "c", [[370, 262], [444, 214], [540, 220]], 70, [[0.62, -1, 0.7]], [true, false]),
      finger(r, "d", [[690, 230], [606, 270], [534, 350]], 88, [[0.24, -1, 0.9], [0.6, 1, 1]], [false, true]),
      finger(r, "e", [[774, 244], [742, 332], [672, 390]], 78, [[0.55, -1, 0.8]], [false, true]),
      coin(r, 700, 478, 78, 70),
      coin(r, 584, 508, 66, 58),
      coin(r, 778, 556, 60, 54),
    ].join("");
  },
};

export default art;

function finger(r, id, line, width, knobs, snapped) {
  const w = (t) => width * (0.96 + 0.13 * Math.sin(t * 13 + width));
  const points = spine(line, 60);
  // stubby side knobs, each joined to the finger and lit the same way
  const shoots = knobs.map(([at, side, long]) => {
    const p = points[Math.round(at * 60)];
    const h = w(p.t) / 2;
    const to = [p.x - p.ty * side * h * 1.7 * long + p.tx * 16, p.y + p.tx * side * h * 1.7 * long + p.ty * 16];
    return [[p.x, p.y], to];
  });
  const body = brush(line, w, 48) + shoots.map((s) => brush(s, [width * 0.66, width * 0.5], 12)).join("");
  const lit = shoots.map((s) => brush(s.map(([x, y]) => [x - width * 0.09, y - width * 0.12]), [width * 0.44, width * 0.34], 12)).join("");
  // broken scale rings: short arcs from one edge or the other, never quite level
  let rings = "";
  for (let i = 4; i < 58; i += 5 + Math.floor(r() * 4)) {
    const p = points[i];
    const h = w(p.t) / 2;
    const side = r() > 0.5 ? 1 : -1;
    const at = (s, along) => [p.x - p.ty * h * s + p.tx * along, p.y + p.tx * h * s + p.ty * along];
    rings += brush([at(side * 1.15, (r() - 0.5) * 10), at(side * 0.4, 7), at(-side * (r() * 0.7), 2)], [8, 1.4], 14);
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = [Math.min(...xs) - 70, Math.min(...ys) - 70, Math.max(...xs) + 70, Math.max(...ys) + 70];
  const ends = [points[0], points[points.length - 1]];
  const faces = snapped
    .map((broken, k) => {
      if (!broken) return "";
      const p = ends[k];
      const dir = k ? 1 : -1;
      const tip = [p.x + p.tx * dir * w(p.t) * 0.3, p.y + p.ty * dir * w(p.t) * 0.3];
      const angle = (Math.atan2(p.ty, p.tx) * 180) / Math.PI;
      return (
        ink(smooth(oval(tip[0], tip[1], width * 0.2, width * 0.38, { count: 9, rot: angle, jitter: 0.08, r })), INK.oro) +
        ink(smooth(oval(tip[0], tip[1], width * 0.12, width * 0.25, { count: 8, rot: angle, jitter: 0.1, r })), INK.naranja)
      );
    })
    .join("");
  return [
    // the shadow that parts it from the finger underneath
    ink(brush(line.map(([x, y]) => [x + 8, y + 12]), w, 48), INK.nogal),
    ink(body, INK.siena),
    inside(
      `turmeric-${id}`,
      body,
      ink(lit, INK.teja) +
        ink(brush(line.map(([x, y]) => [x - width * 0.1, y - width * 0.14]), (t) => w(t) * 0.7, 48), INK.teja) +
        // flakes where the thin skin has rubbed away
        ink([0.2, 0.55, 0.82].map((t) => {
          const p = points[Math.round(t * 60)];
          return smooth(oval(p.x - width * 0.12, p.y - width * 0.2, width * 0.3, width * 0.14, { count: 11, rot: (Math.atan2(p.ty, p.tx) * 180) / Math.PI, jitter: 0.36, r }));
        }).join(""), INK.naranja) +
        ink(rings, INK.siena) +
        ink(dots(r, 50, box, [1.8, 3.2]), INK.canela),
    ),
    faces,
  ].join("");
}

/** A cut coin: brown rind, deep orange flesh and the faint inner ring. */
function coin(r, cx, cy, rx, ry) {
  const face = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, rx * f, ry * f, { count: 11, jitter: 0.035, r }));
  return [
    ink(face(1, 9, 15), INK.nogal),
    ink(face(1), INK.siena),
    ink(face(0.86), INK.naranja),
    ink(face(0.56), INK.oro),
    ink(face(0.48), INK.naranja),
    ink(dots(r, 20, [cx - rx * 0.55, cy - ry * 0.55, cx + rx * 0.55, cy + ry * 0.55], [2.2, 3.6]), INK.teja),
    ink(dots(r, 8, [cx - rx * 0.7, cy - ry * 0.7, cx, cy], [2, 3]), INK.paja),
  ].join("");
}
