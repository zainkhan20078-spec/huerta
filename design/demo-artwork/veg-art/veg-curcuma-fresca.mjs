// Cúrcuma fresca: loose little fingers, much finer than ginger, ringed all along, brown-orange
// outside and a fierce orange wherever they are snapped or sliced.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    // [name, spine, width, side buds as [where along, which side], snapped end]
    return [
      finger(r, "a", [[516, 92], [596, 58], [686, 72], [792, 44]], 62, [[0.42, -1]], false),
      finger(r, "b", [[676, 188], [752, 224], [774, 306], [838, 352]], 66, [[0.3, 1]], false),
      finger(r, "c", [[366, 188], [448, 146], [536, 178], [618, 150]], 68, [[0.56, -1]], true),
      finger(r, "d", [[714, 140], [652, 228], [556, 250], [490, 320]], 76, [[0.34, 1], [0.66, -1]], true),
      finger(r, "e", [[738, 298], [680, 378], [592, 372], [528, 424]], 72, [[0.3, -1]], true),
      coin(r, 720, 466, 76, 68),
      coin(r, 602, 512, 66, 58),
      coin(r, 798, 548, 58, 52),
    ].join("");
  },
};

export default art;

function finger(r, id, line, width, buds, snapped) {
  const w = (t) => width * (0.98 - 0.1 * t + 0.07 * Math.sin(t * 17 + width));
  const points = spine(line, 60);
  // stubby side shoots, each joined to the finger
  const shoots = buds.map(([at, side]) => {
    const p = points[Math.round(at * 60)];
    const h = w(p.t) / 2;
    const from = [p.x, p.y];
    const to = [p.x - p.ty * side * h * 1.9 + p.tx * 12, p.y + p.tx * side * h * 1.9 + p.ty * 12];
    return brush([from, to], [width * 0.66, width * 0.46], 12);
  });
  const body = brush(line, w, 48) + shoots.join("");
  let rings = "";
  for (let i = 5; i < 56; i += 6 + Math.floor(r() * 3)) {
    const p = points[i];
    const h = w(p.t) / 2;
    rings += brush([[p.x - p.ty * h, p.y + p.tx * h], [p.x + p.tx * 9, p.y + p.ty * 9], [p.x + p.ty * h, p.y - p.tx * h]], (t) => 6.5 * Math.sin(Math.PI * t) + 1, 16);
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = [Math.min(...xs) - 70, Math.min(...ys) - 70, Math.max(...xs) + 70, Math.max(...ys) + 70];
  const end = points[points.length - 1];
  const angle = (Math.atan2(end.ty, end.tx) * 180) / Math.PI;
  const tip = [end.x + end.tx * w(1) * 0.3, end.y + end.ty * w(1) * 0.3];
  return [
    ink(body, INK.siena),
    inside(
      `turmeric-${id}`,
      body,
      ink(brush(line.map(([x, y]) => [x - width * 0.1, y - width * 0.14]), (t) => w(t) * 0.72, 48), INK.teja) +
        ink(brush(line.map(([x, y]) => [x - width * 0.18, y - width * 0.24]), (t) => w(t) * 0.24, 48), INK.naranja) +
        ink(rings, INK.siena) +
        ink(dots(r, 44, box, [1.8, 3]), INK.canela),
    ),
    // a snapped end shows the colour inside
    snapped
      ? ink(smooth(oval(tip[0], tip[1], width * 0.2, width * 0.38, { count: 9, rot: angle, jitter: 0.08, r })), INK.oro) +
        ink(smooth(oval(tip[0], tip[1], width * 0.12, width * 0.25, { count: 8, rot: angle, jitter: 0.1, r })), INK.naranja)
      : "",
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
