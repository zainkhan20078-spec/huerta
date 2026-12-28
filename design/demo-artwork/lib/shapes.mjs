// Small drawing tools for the product art. Everything is deterministic: the same
// input always gives the same SVG, so a rebuild never changes a picture by accident.

/** Seeded random numbers (mulberry32). Returns a function giving values in [0, 1). */
export function rng(seed) {
  let a = typeof seed === "string" ? hash(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}

export const between = (r, lo, hi) => lo + r() * (hi - lo);
export const lerp = (a, b, t) => a + (b - a) * t;
const n = (v) => Math.round(v * 10) / 10;

/**
 * A smooth closed or open path through points [x, y] (Catmull-Rom).
 * A third value of 1 marks a corner: the line arrives and leaves sharply there
 * (leaf tips, the nipple of a lemon, the point of an almond).
 */
export function smooth(points, { closed = true, k = 1 / 6 } = {}) {
  const len = points.length;
  const at = (i) => (closed ? points[(i + len) % len] : points[Math.max(0, Math.min(len - 1, i))]);
  let d = `M${n(points[0][0])} ${n(points[0][1])}`;
  const last = closed ? len : len - 1;
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1 = p1[2] ? [lerp(p1[0], p2[0], 0.18), lerp(p1[1], p2[1], 0.18)] : [p1[0] + (p2[0] - p0[0]) * k, p1[1] + (p2[1] - p0[1]) * k];
    const c2 = p2[2] ? [lerp(p2[0], p1[0], 0.18), lerp(p2[1], p1[1], 0.18)] : [p2[0] - (p3[0] - p1[0]) * k, p2[1] - (p3[1] - p1[1]) * k];
    d += `C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(p2[0])} ${n(p2[1])}`;
  }
  return closed ? `${d}Z` : d;
}

/** A straight-edged polygon, for shapes that are already densely sampled. */
export function poly(points) {
  return `M${points.map((p) => `${n(p[0])} ${n(p[1])}`).join("L")}Z`;
}

/** Points sampled along the open spline through `points`, with unit tangents. */
export function spine(points, steps = 48) {
  const len = points.length;
  const at = (i) => points[Math.max(0, Math.min(len - 1, i))];
  const seg = len - 1;
  const out = [];
  for (let s = 0; s <= steps; s++) {
    const u = (s / steps) * seg;
    const i = Math.min(seg - 1, Math.floor(u));
    const t = u - i;
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const t2 = t * t;
    const t3 = t2 * t;
    const pos = [0, 1].map(
      (c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3),
    );
    const tan = [0, 1].map((c) => 0.5 * (-p0[c] + p2[c] + 2 * (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t + 3 * (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t2));
    const m = Math.hypot(tan[0], tan[1]) || 1;
    out.push({ x: pos[0], y: pos[1], tx: tan[0] / m, ty: tan[1] / m, t: s / steps });
  }
  return out;
}

/**
 * A stroke that changes width along its length, returned as a filled shape.
 * `width(t)` is the full width at position t (0 = start, 1 = end).
 */
export function brush(points, width, steps = 48) {
  const w = typeof width === "function" ? width : (t) => lerp(width[0], width[1], t);
  const line = spine(points, steps);
  const left = [];
  const right = [];
  for (const p of line) {
    const h = w(p.t) / 2;
    left.push([p.x - p.ty * h, p.y + p.tx * h]);
    right.push([p.x + p.ty * h, p.y - p.tx * h]);
  }
  // a round cap: half a circle from one edge to the other
  const cap = (p, dir) => {
    const h = w(p.t) / 2;
    return [1, 2, 3, 4, 5].map((i) => {
      const a = (i * Math.PI) / 6;
      const [side, ahead] = [Math.cos(a) * h * dir, Math.sin(a) * h * dir];
      return [p.x - p.ty * side + p.tx * ahead, p.y + p.tx * side + p.ty * ahead];
    });
  };
  return poly([...left, ...cap(line[line.length - 1], 1), ...right.reverse(), ...cap(line[0], -1)]);
}

/**
 * A leaf blade built around its midrib.
 * `half(t, side)` is the half width at t; side is +1 or -1.
 * `wave` ruffles the margin; `teeth` saws it.
 */
export function leaf(points, half, { steps = 90, wave = 0, waves = 6, teeth = 0, toothCount = 20, phase = 0 } = {}) {
  const line = spine(points, steps);
  const edge = (side) =>
    line.map((p) => {
      let h = half(p.t, side);
      const fade = Math.sin(Math.PI * Math.min(1, Math.max(0, p.t)));
      h += wave * fade * Math.sin(2 * Math.PI * waves * p.t + phase + (side > 0 ? 0 : 2.1));
      if (teeth) h += teeth * fade * (((p.t * toothCount + (side > 0 ? 0 : 0.5)) % 1) - 0.5) * 2;
      h = Math.max(0, h);
      return [p.x - p.ty * h * side, p.y + p.tx * h * side];
    });
  const a = edge(1);
  const b = edge(-1);
  return {
    d: poly([...a, ...b.reverse()]),
    /** One half only, from margin to midrib: used to shade half a leaf. */
    halfD: (side) => poly([...edge(side), ...line.map((p) => [p.x, p.y]).reverse()]),
    /** Point on the midrib at t, with its tangent. */
    at(t) {
      return line[Math.round(Math.max(0, Math.min(1, t)) * steps)];
    },
  };
}

/** Side veins from a leaf's midrib out towards the margin, as tapered strokes. */
export function veins(blade, half, { from = 0.12, to = 0.86, count = 6, angle = 48, reach = 0.82, width = 9, curve = 0.22 } = {}) {
  const out = [];
  for (let i = 0; i < count; i++) {
    for (const side of [1, -1]) {
      const t = from + ((to - from) * (i + (side > 0 ? 0 : 0.5))) / count;
      const p = blade.at(t);
      const a = (angle * Math.PI) / 180;
      const dirx = p.tx * Math.cos(a) - p.ty * side * Math.sin(a);
      const diry = p.ty * Math.cos(a) + p.tx * side * Math.sin(a);
      const L = half(Math.min(0.97, t + 0.1), side) * reach * 1.25;
      if (L < 14) continue;
      const mid = [p.x + dirx * L * 0.55, p.y + diry * L * 0.55];
      const end = [p.x + dirx * L + p.tx * L * curve, p.y + diry * L + p.ty * L * curve];
      const w = width * (1 - t * 0.55);
      out.push(brush([[p.x, p.y], mid, end], [w, 1.2], 16));
    }
  }
  return out.join("");
}

/** Points round an ellipse, each nudged a little so the circle looks observed. */
export function oval(cx, cy, rx, ry, { count = 12, rot = 0, jitter = 0.012, r = rng(1) } = {}) {
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2;
    const j = 1 + (r() - 0.5) * 2 * jitter;
    const x = Math.cos(a) * rx * j;
    const y = Math.sin(a) * ry * j;
    return [cx + x * c - y * s, cy + x * s + y * c];
  });
}

/**
 * Moves local points: rotate by `rot` degrees, scale, then translate. A plain
 * point comes back as [x, y] only, so it can be spread into `oval()`.
 */
export function place(points, [dx, dy], rot = 0, scale = 1) {
  const c = Math.cos((rot * Math.PI) / 180) * scale;
  const s = Math.sin((rot * Math.PI) / 180) * scale;
  return points.map(([x, y, corner]) => (corner ? [dx + x * c - y * s, dy + x * s + y * c, corner] : [dx + x * c - y * s, dy + x * s + y * c]));
}

/**
 * Random dots inside a box. `keep(x, y)` returns a probability, so a stipple can
 * thicken towards the shadow side without any gradient.
 */
export function dots(r, count, [x0, y0, x1, y1], radius, keep = () => 1) {
  let d = "";
  let placed = 0;
  for (let tries = 0; placed < count && tries < count * 30; tries++) {
    const x = between(r, x0, x1);
    const y = between(r, y0, y1);
    if (r() > keep(x, y)) continue;
    const rad = typeof radius === "number" ? radius : between(r, radius[0], radius[1]);
    d += `M${n(x - rad)} ${n(y)}a${n(rad)} ${n(rad)} 0 1 0 ${n(rad * 2)} 0a${n(rad)} ${n(rad)} 0 1 0 ${n(-rad * 2)} 0Z`;
    placed++;
  }
  return d;
}

/** A five-or-more pointed star with soft points: calyces and stem scars. */
export function star(cx, cy, points, outer, inner, rot = 0, r = null) {
  const out = [];
  for (let i = 0; i < points * 2; i++) {
    const a = (rot * Math.PI) / 180 + (i * Math.PI) / points;
    const jitter = r ? 1 + (r() - 0.5) * 0.3 : 1;
    const rad = (i % 2 ? inner : outer) * jitter;
    out.push([cx + Math.cos(a) * rad, cy + Math.sin(a) * rad, i % 2 ? 0 : 1]);
  }
  return out;
}

/**
 * A highlight engraved as a crescent of dots that follows the form: it swells in
 * the middle and dies away at both ends. `from`/`to` are angles in degrees,
 * clockwise from the right; `at` is how far out from the centre it runs.
 */
export function glint(r, cx, cy, rx, ry, { from = 188, to = 268, at = 0.74, band = 0.13, count = 70, size = 4.4, rot = 0 } = {}) {
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  let d = "";
  for (let i = 0; i < count; i++) {
    const u = (i + r()) / count;
    const swell = Math.sin(Math.PI * u);
    const a = ((from + (to - from) * u) * Math.PI) / 180;
    const f = at + (r() - 0.5) * 2 * band * swell;
    const rad = Math.max(1.1, size * Math.pow(swell, 0.8) * (0.55 + r() * 0.6));
    const [x, y] = [Math.cos(a) * rx * f, Math.sin(a) * ry * f];
    const [px, py] = [cx + x * c - y * s, cy + x * s + y * c];
    d += `M${n(px - rad)} ${n(py)}a${n(rad)} ${n(rad)} 0 1 0 ${n(rad * 2)} 0a${n(rad)} ${n(rad)} 0 1 0 ${n(-rad * 2)} 0Z`;
  }
  return d;
}
