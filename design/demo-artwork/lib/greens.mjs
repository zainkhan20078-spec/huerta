// Parts shared by the brassicas and other heads.
import { INK } from "./inks.mjs";
import { ink, inside } from "./print.mjs";
import { brush, dots, leaf, oval, smooth, veins } from "./shapes.mjs";

/**
 * A round outer leaf of a cabbage: a broad cupped blade on a fat midrib that
 * throws a net of veins.
 */
export function wrapper(midrib, width, { fill, shade, rib = INK.salvia, wave = 8, waves = 4, phase = 0 } = {}) {
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.58))), 0.62);
  const blade = leaf(midrib, half, { wave, waves, phase });
  return [
    ink(blade.d, fill),
    ink(blade.halfD(1), shade),
    ink(brush(midrib.slice(0, 3), [width * 0.3, 3]), rib),
    ink(veins(blade, half, { from: 0.08, to: 0.72, count: 4, width: width * 0.1, angle: 46, reach: 0.8, curve: 0.5 }), rib),
    ink(veins(blade, half, { from: 0.2, to: 0.66, count: 3, width: width * 0.045, angle: 78, reach: 0.55, curve: 0.4 }), rib, 'opacity="0.8"'),
  ].join("");
}

/** A knot of pale curds, as on a cauliflower: rounded lumps packed in a dome. */
export function curd(r, id, cx, cy, radius, { base, lit, shade }) {
  // `lit` is the colour of each knot, `base` shows between them
  const pts = [];
  const bumps = Math.round(radius / 9);
  for (let i = 0; i < bumps; i++) {
    const a = (i / bumps) * Math.PI * 2;
    const a2 = ((i + 0.5) / bumps) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * radius * 0.88, cy + Math.sin(a) * radius * 0.86, 1]);
    pts.push([cx + Math.cos(a2) * radius * (1.05 + r() * 0.08), cy + Math.sin(a2) * radius * (1.02 + r() * 0.08)]);
  }
  const shape = smooth(pts, { k: 0.24 });
  const box = [cx - radius, cy - radius, cx + radius, cy + radius];
  // the head is itself made of little knots, each with its own shadow side
  let knots = "";
  let caps = "";
  const step = radius * 0.34;
  for (let y = cy - radius; y < cy + radius; y += step * 0.86) {
    for (let x = cx - radius; x < cx + radius; x += step) {
      const [px, py] = [x + (r() - 0.5) * step * 0.6 + (Math.round((y - cy) / step) % 2) * step * 0.5, y + (r() - 0.5) * step * 0.5];
      if (Math.hypot(px - cx, py - cy) > radius * 0.9) continue;
      const rad = step * (0.5 + r() * 0.18);
      knots += smooth(oval(px + 3, py + 4, rad, rad * 0.94, { count: 8, jitter: 0.08, r }));
      caps += smooth(oval(px - 1, py - 2, rad * 0.86, rad * 0.8, { count: 8, jitter: 0.08, r }));
    }
  }
  return [
    ink(shape, shade),
    inside(
      id,
      shape,
      ink(smooth(oval(cx - radius * 0.12, cy - radius * 0.14, radius * 0.93, radius * 0.9, { count: 12, r })), base) +
        ink(knots, shade) +
        ink(caps, lit) +
        ink(dots(r, Math.round(radius * 0.5), box, [1.6, 3], (x, y) => Math.max(0, (x - cx) / radius + (y - cy) / radius + 0.2)), shade),
    ),
  ].join("");
}
