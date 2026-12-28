// Romanesco: cones made of cones, winding round in spirals.
import { wrapper } from "../lib/greens.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.violeta,
  draw() {
    const [cx, cy] = [582, 250];
    const green = { fill: INK.verde, shade: INK.bosque, rib: INK.salvia };
    // cones placed by the golden angle on a dome, the tallest in the middle
    const cones = [];
    for (let i = 0; i < 46; i++) {
      const a = i * 2.39996;
      const d = Math.sqrt(i / 46) * 214;
      const [x, y] = [cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.8 - (1 - d / 214) * 36];
      cones.push({ x, y, d, size: 30 + (i / 46) * 38, lean: (Math.cos(a) * d) / 7 });
    }
    cones.sort((p, q) => q.d - p.d);
    return [
      wrapper([[620, 470], [480, 360], [404, 240], [384, 90]], 108, green),
      wrapper([[660, 470], [780, 350], [822, 220], [822, 60]], 100, { ...green, phase: 2 }),
      ...cones.map((c) => cone(c.x, c.y, c.size, c.lean, 2)),
      cone(cx, cy - 48, 76, 0, 3),
      wrapper([[650, 600], [520, 500], [430, 420], [352, 368]], 92, { ...green, fill: INK.olivo, shade: INK.verde, phase: 1 }),
      wrapper([[670, 600], [760, 480], [800, 380], [856, 286]], 96, { ...green, fill: INK.olivo, shade: INK.verde, phase: 3 }),
    ].join("");
  },
};

export default art;

/** A pointed bud; while `depth` lasts it is built of smaller ones in a spiral. */
function cone(x, y, size, lean, depth) {
  const P = (pts) => place(pts, [x, y], lean);
  const shape = [[0, -size * 1.32, 1], [size * 0.44, -size * 0.7], [size * 0.86, -size * 0.04], [size * 0.7, size * 0.5], [0, size * 0.68], [-size * 0.7, size * 0.5], [-size * 0.86, -size * 0.04], [-size * 0.44, -size * 0.7]];
  const lit = [[0, -size * 1.24, 1], [size * 0.2, -size * 0.62], [size * 0.3, size * 0.06], [-size * 0.06, size * 0.46], [-size * 0.6, size * 0.36], [-size * 0.74, -size * 0.06], [-size * 0.36, -size * 0.68]];
  const out = [ink(smooth(P(shape.map(([px, py, c]) => [px * 1.08 + 2, py * 1.06 + 5, c]))), INK.aceite), ink(smooth(P(shape)), INK.oliva), ink(smooth(P(lit)), INK.lima)];
  if (depth <= 1) {
    out.push(ink(smooth(P([[0, -size * 1.16, 1], [size * 0.08, -size * 0.6], [-size * 0.3, -size * 0.36], [-size * 0.34, -size * 0.72]])), INK.brote));
    return out.join("");
  }
  const count = depth === 3 ? 13 : 7;
  const small = [];
  for (let i = 0; i < count; i++) {
    const u = (i + 0.5) / count;
    const a = i * 2.39996;
    small.push({ px: Math.cos(a) * size * 0.66 * u, py: -size * 0.92 + u * size * 1.2 + Math.sin(a) * size * 0.14, s: size * (0.16 + u * 0.2) });
  }
  for (const c of small.reverse()) {
    const [[px, py]] = P([[c.px, c.py]]);
    out.push(cone(px, py, c.s, lean + c.px / 4, depth - 1));
  }
  out.push(cone(...P([[0, -size * 0.98]])[0], size * 0.24, lean, 1));
  return out.join("");
}
