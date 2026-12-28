// Shared by the vegetable pictures: the two-plate body, printed-over mixes, calyces and
// stalks. Built only on lib/, and every colour is one of the existing inks.
import { INK } from "./lib/inks.mjs";
import { ink, inside } from "./lib/print.mjs";
import { brush } from "./lib/shapes.mjs";

/** Local outline points scaled about the origin and shifted: the lit plate of a form. */
export const lifted = (points, fx, fy = fx, dx = 0, dy = 0) => points.map(([x, y, c]) => [x * fx + dx, y * fy + dy, c]);

/** The set's volume: the body in its shade ink, then the lit plate and detail clipped inside. */
export const plated = (id, body, shade, content) => ink(body, shade) + inside(id, body, content);

/** Two inks printed one over the other, for the pinks and greys no single ink gives. */
export const mixed = (d, base, top, amount) => ink(d, base) + ink(d, top, `opacity="${amount}"`);

/** A calyx seen from the stalk side: tapering sepals that curl as they go. */
export function calyx(r, [x, y], { count = 5, length = 60, width = 15, rot = -90, curl = 0.5, squash = 1, fill = INK.hoja, rib = INK.lima } = {}) {
  let body = "";
  let ribs = "";
  for (let i = 0; i < count; i++) {
    const a = ((rot + (i * 360) / count + (r() - 0.5) * 24) * Math.PI) / 180;
    const len = length * (0.78 + r() * 0.36);
    const bend = curl * (0.4 + r() * 0.6) * (r() > 0.5 ? 1 : -1);
    const at = (f, da) => [x + Math.cos(a + da) * len * f, y + Math.sin(a + da) * len * f * squash];
    const line = [[x, y], at(0.46, 0), at(0.76, bend * 0.45), at(1, bend)];
    body += brush(line, (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * (0.2 + t * 0.8))), 0.9) + 1.5, 20);
    ribs += brush(line.slice(0, 3), [Math.max(5, width * 0.28), 1.2], 14);
  }
  return ink(body, fill) + (rib ? ink(ribs, rib) : "");
}

/** A green stalk with one lighter edge on the side the light comes from. */
export function stalk(points, [from, to], fill = INK.hoja, light = INK.lima) {
  const edge = points.map(([x, y]) => [x - from * 0.16, y - from * 0.12]);
  return ink(brush(points, [from, to], 36), fill) + ink(brush(edge, [from * 0.3, to * 0.3], 36), light);
}

/** Dots of one radius range as separate circles: seeds, salt, freckles placed by hand. */
export const pip = (x, y, rx, ry = rx, rot = 0) => {
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  const p = (dx, dy) => `${(x + dx * c - dy * s).toFixed(1)} ${(y + dx * s + dy * c).toFixed(1)}`;
  return `M${p(-rx, 0)}C${p(-rx, -ry * 1.33)} ${p(rx, -ry * 1.33)} ${p(rx, 0)}C${p(rx, ry * 1.33)} ${p(-rx, ry * 1.33)} ${p(-rx, 0)}Z`;
};
