// Tools shared by the pictures in ./fruit-art. They print through the same press and
// from the same ink drawer as the rest of the set; this adds only the two-plate body
// that gives each fruit its volume and a few shapes the fruit keep needing.
import { ink, inside } from "./lib/print.mjs";
import { brush, oval, place, smooth, spine } from "./lib/shapes.mjs";

/** A transform for local outlines: rotate, scale, then move to `at`. */
export function frame(at, rot = 0, scale = 1) {
  const move = (pts) => place(pts, at, rot, scale);
  move.d = (pts) => smooth(move(pts));
  // two values only: place() also carries the corner mark, which would shift the arguments of a spread call
  move.point = (x, y) => place([[x, y]], at, rot, scale)[0].slice(0, 2);
  return move;
}

/** An outline shrunk about the origin, keeping its corner marks. */
export const shrink = (pts, f, fy = f) => pts.map(([x, y, c]) => [x * f, y * fy, c]);

/** An outline moved by (dx, dy). */
export const shift = (pts, dx, dy) => pts.map(([x, y, c]) => [x + dx, y + dy, c]);

/**
 * A body in two flat plates: the shade ink, then the lit ink shrunk and pushed up
 * and to the left, which leaves a crescent of shade along the lower right. `extra`
 * is printed on top, clipped to the body. The light falls the same way whatever
 * the fruit's rotation.
 */
export function mould(id, pts, { at, rot = 0, scale = 1, shade, lit, f = 0.92, fy = f, dx = -16, dy = -14 }, extra = "") {
  const d = smooth(place(pts, at, rot, scale));
  const plate = smooth(place(shrink(pts, f, fy), [at[0] + dx * scale, at[1] + dy * scale], rot, scale));
  return ink(d, shade) + inside(id, d, ink(plate, lit) + extra);
}

/** The same outline set a little down and right: the thickness behind a cut face. */
export const drop = (pts, at, rot, scale, colour, dx = 13, dy = 20) => ink(smooth(place(pts, [at[0] + dx, at[1] + dy], rot, scale)), colour);

/** A tapered, round-capped stroke. */
export const stroke = (points, widths, colour, steps) => ink(brush(points, widths, steps), colour);

/** A wobbly disc: eyes, scars, seeds, drops. */
export const disc = (r, cx, cy, rx, ry = rx, { count = 9, rot = 0, jitter = 0.07 } = {}) => smooth(oval(cx, cy, rx, ry, { count, rot, jitter, r }));

/** A pip: a teardrop with its point towards `rot` degrees (0 is up). */
export function pip(x, y, len, wid, rot = 0) {
  return smooth(place([[0, -len / 2, 1], [wid * 0.42, -len * 0.04], [wid / 2, len * 0.22], [wid * 0.28, len * 0.45], [0, len / 2], [-wid * 0.28, len * 0.45], [-wid / 2, len * 0.22], [-wid * 0.42, -len * 0.04]], [x, y], rot));
}

/** Points along the part of a spline between a and b (0..1): a stretch of a curve. */
export function stretch(points, a, b, count = 7) {
  const line = spine(points, 120);
  return Array.from({ length: count }, (_, i) => {
    const p = line[Math.round((a + ((b - a) * i) / (count - 1)) * 120)];
    return [p.x, p.y];
  });
}

/** A stroke that swells in the middle and dies at both ends: stripes, ridges, creases. */
export const swell = (points, width, steps = 32) => brush(points, (t) => 1 + width * Math.sin(Math.PI * t), steps);

/** A point at `deg` degrees (clockwise from the right) on an ellipse. */
export const polar = (cx, cy, rx, ry = rx) => (deg, f = 1) => [cx + Math.cos((deg * Math.PI) / 180) * rx * f, cy + Math.sin((deg * Math.PI) / 180) * ry * f];

/**
 * Broken upright stripes running from the stalk end towards the base, following the
 * round of the fruit: what a striped apple has and a plain one does not.
 */
export function stripes(r, P, { count, rx, top, bottom, width, span = [0.4, 0.95] }) {
  let d = "";
  for (let i = 0; i < count; i++) {
    const u = ((i + 0.15 + r() * 0.7) / count) * 2 - 1;
    const bulge = Math.sin((u * Math.PI) / 2) * rx;
    const line = P([[u * 20, top], [bulge * 0.72, top * 0.7], [bulge, (top + bottom) / 2], [bulge * 0.74, bottom * 0.7], [u * 28, bottom]]);
    const length = span[0] + r() * (span[1] - span[0]);
    const from = r() * (1 - length);
    d += swell(stretch(line, from, from + length, 9), width[0] + r() * (width[1] - width[0]));
  }
  return d;
}

/** Centres of a loose hexagonal packing inside `keep(x, y)`, those furthest from the middle first. */
export function packed(r, keep, [x0, y0, x1, y1], step) {
  const points = [];
  let row = 0;
  for (let y = y0; y <= y1; y += step * 0.86, row++) {
    for (let x = x0 + (row % 2) * (step / 2); x <= x1; x += step) {
      const p = [x + (r() - 0.5) * step * 0.2, y + (r() - 0.5) * step * 0.2];
      if (keep(p[0], p[1])) points.push(p);
    }
  }
  return points.sort((a, b) => Math.hypot(b[0], b[1]) - Math.hypot(a[0], a[1]));
}

/**
 * Drupelets: the little beads a raspberry or blackberry is made of. Each is two flat
 * plates and a fleck of light, so the berry bulges bead by bead.
 */
export function drupes(r, centres, radius, { shade, lit, spot }) {
  return centres
    .map(
      ([x, y]) =>
        ink(disc(r, x, y, radius, radius, { jitter: 0.04 }), shade) +
        ink(disc(r, x - radius * 0.14, y - radius * 0.18, radius * 0.78), lit) +
        ink(disc(r, x - radius * 0.36, y - radius * 0.4, radius * 0.22, radius * 0.18, { rot: -35 }), spot),
    )
    .join("");
}
