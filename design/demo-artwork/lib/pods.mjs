// Pods, fresh and dry: a case drawn along a curved line, closed or split.
import { INK } from "./inks.mjs";
import { ink, inside } from "./print.mjs";
import { brush, poly, smooth, spine } from "./shapes.mjs";

/** The outline of a pod along `line`; `bumps` swells it over each seed. */
export function podShape(line, width, { bumps = 0, depth = 0.12, tipStart = 0.14, tipEnd = 0.2 } = {}) {
  const points = spine(line, 90);
  const half = (t) => {
    const ends = Math.min(1, 0.16 + t / tipStart) * Math.min(1, 0.04 + (1 - t) / tipEnd);
    const swell = bumps ? 1 + depth * (Math.cos(t * bumps * Math.PI * 2) * -0.5 + 0.5) - depth / 2 : 1;
    return (width / 2) * Math.pow(ends, 0.6) * swell;
  };
  const edge = (side) => points.map((p) => [p.x - p.ty * half(p.t) * side, p.y + p.tx * half(p.t) * side]);
  return {
    d: poly([...edge(1), ...edge(-1).reverse()]),
    at: (t) => points[Math.round(t * 90)],
    half,
    /** A band offset from the middle: f = 0 centre, 1 one edge, -1 the other. */
    band: (f, w, from = 0.04, to = 0.96) => brush(points.filter((p) => p.t >= from && p.t <= to).filter((_, i) => i % 4 === 0).map((p) => [p.x - p.ty * half(p.t) * f, p.y + p.tx * half(p.t) * f]), (t) => w * Math.sin(Math.PI * (0.08 + t * 0.84)), 60),
  };
}

/** The little green cap and stalk where a pod was picked. */
export function podStalk(pod, fill = INK.olivo, size = 1) {
  const p = pod.at(0);
  const [bx, by] = [p.x, p.y];
  const back = (d, s) => [bx - p.tx * d - p.ty * s, by - p.ty * d + p.tx * s];
  return (
    ink(brush([back(-4, 0), back(30 * size, 4), back(48 * size, 18 * size)], [15 * size, 9 * size]), fill) +
    ink(smooth([back(-30 * size, 2), [...back(2, -22 * size), 1], back(12 * size, 0), [...back(0, 22 * size), 1]]), fill)
  );
}

/** A closed pod with a lit side and a seam. */
export function closedPod(id, line, width, { fill, lit, shade, seam, ...opts }) {
  const pod = podShape(line, width, opts);
  return ink(pod.d, fill) + inside(id, pod.d, ink(pod.band(-0.46, width * 0.34), lit) + ink(pod.band(0.66, width * 0.34), shade) + ink(pod.band(0.1, width * 0.07), seam)) + podStalk(pod, shade, width / 100);
}
