// Cúrcuma fresca: a hand of slim ringed fingers, much finer than ginger, with a thin
// orange-brown skin and a fierce orange wherever it is snapped or sliced.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    return [
      // [name, spine, width, snapped tip]
      finger(r, "a", [[566, 246], [520, 196], [500, 124]], 48, true),
      finger(r, "b", [[618, 218], [598, 146], [620, 78]], 56, false),
      finger(r, "c", [[668, 200], [698, 126], [764, 90]], 46, false),
      finger(r, "d", [[694, 208], [750, 186], [824, 196]], 50, false),
      finger(r, "e", [[636, 236], [672, 282], [660, 336]], 50, true),
      finger(r, "main", [[488, 290], [566, 244], [640, 208], [712, 212]], 80, false),
      finger(r, "loose", [[398, 190], [424, 250], [412, 312]], 50, true),
      coin(r, 692, 458, 76, 68),
      coin(r, 582, 506, 64, 56),
      coin(r, 772, 544, 56, 50),
    ].join("");
  },
};

export default art;

function finger(r, id, line, width, snapped) {
  const w = (t) => width * (1 - 0.14 * t + 0.07 * Math.sin(t * 17 + width));
  const points = spine(line, 60);
  const body = brush(line, w, 48);
  // the ring scars that mark every joint: close, fine and right across
  let rings = "";
  let pale = "";
  for (let i = 6; i < 56; i += 7 + Math.floor(r() * 3)) {
    const p = points[i];
    const h = w(p.t) / 2;
    const at = (s, along) => [p.x - p.ty * h * s + p.tx * along, p.y + p.tx * h * s + p.ty * along];
    const sag = 5 + r() * 5;
    rings += brush([at(1.12, -sag / 2), at(0, sag), at(-1.12, -sag / 2)], [5.6, 5.6], 16);
    pale += brush([at(0.8, -sag / 2 + 7), at(0, sag + 7), at(-0.8, -sag / 2 + 7)], (t) => 5 * Math.sin(Math.PI * t), 16);
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = [Math.min(...xs) - 50, Math.min(...ys) - 50, Math.max(...xs) + 50, Math.max(...ys) + 50];
  let face = "";
  if (snapped) {
    const p = points[points.length - 1];
    const tip = [p.x + p.tx * w(1) * 0.34, p.y + p.ty * w(1) * 0.34];
    const angle = (Math.atan2(p.ty, p.tx) * 180) / Math.PI;
    face =
      ink(smooth(oval(tip[0], tip[1], width * 0.26, width * 0.47, { count: 9, rot: angle, jitter: 0.06, r })), INK.oro) +
      ink(smooth(oval(tip[0], tip[1], width * 0.17, width * 0.33, { count: 8, rot: angle, jitter: 0.1, r })), INK.naranja);
  }
  return [
    ink(brush(line.map(([x, y]) => [x + 8, y + 13]), w, 48), INK.key, 'opacity="0.42"'),
    ink(body, INK.siena),
    inside(
      `turmeric-${id}`,
      body,
      ink(brush(line.map(([x, y]) => [x - width * 0.1, y - width * 0.15]), (t) => w(t) * 0.74, 48), INK.cuero) +
        // where the skin has rubbed off
        ink([0.34, 0.78].map((t) => smooth(oval(points[Math.round(t * 60)].x - width * 0.1, points[Math.round(t * 60)].y - width * 0.14, width * 0.3, width * 0.16, { count: 10, rot: r() * 180, jitter: 0.34, r }))).join(""), INK.teja) +
        ink(pale, INK.canela) +
        ink(rings, INK.nogal) +
        ink(dots(r, 34, box, [1.8, 3]), INK.teja),
    ),
    face,
  ].join("");
}

/** A cut coin: brown rind, deep orange flesh and the faint inner ring. */
function coin(r, cx, cy, rx, ry) {
  const face = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, rx * f, ry * f, { count: 11, jitter: 0.035, r }));
  return [
    ink(face(1, 9, 15), INK.nogal),
    ink(face(1), INK.siena),
    ink(face(0.87), INK.naranja),
    ink(face(0.57), INK.oro),
    ink(face(0.48), INK.naranja),
    ink(dots(r, 20, [cx - rx * 0.55, cy - ry * 0.55, cx + rx * 0.55, cy + ry * 0.55], [2.2, 3.6]), INK.teja),
    ink(dots(r, 8, [cx - rx * 0.7, cy - ry * 0.7, cx, cy], [2, 3]), INK.paja),
  ].join("");
}
