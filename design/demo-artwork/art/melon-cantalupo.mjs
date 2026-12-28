// Melón Cantalupo: round, ribbed by green furrows and roughened with a cork net; halved,
// it is deep salmon orange round a wet knot of seeds.
import { foliage } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, oval, smooth } from "../lib/shapes.mjs";
import { disc, mould, packed, pip, stroke, swell } from "../lib/fruit.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    // the broad lobed leaf of the gourd family
    const half = (t) => 104 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.62))), 0.7) * (1 + 0.14 * Math.cos(t * 17));
    return [
      foliage([[640, 84], [544, 30], [444, 34], [372, 100]], half, { side: -1, width: 6 }),
      whole(r, 610, 190, 204, 192),
      stroke([[612, 14], [624, -8], [650, -18]], [26, 18], INK.olivo),
      stroke([[612, 12], [580, 26], [540, 6], [552, -14], [570, -6]], [9, 5], INK.hoja),
      half_(r, 640, 438, 150),
    ].join("");
  },
};

export default art;

function whole(r, cx, cy, rx, ry) {
  const outline = oval(0, 0, rx, ry, { count: 16, jitter: 0.007, r });
  // cork netting: short crooked cracks at every angle, never a regular mesh
  let net = "";
  for (const [x, y] of packed(r, (x, y) => (x / rx) ** 2 + (y / ry) ** 2 < 1, [-rx, -ry, rx, ry], 31)) {
    const a = r() * Math.PI;
    const len = 15 + r() * 16;
    const bend = (r() - 0.5) * 16;
    const [dx, dy] = [Math.cos(a) * len, Math.sin(a) * len];
    net += brush([[cx + x - dx, cy + y - dy], [cx + x - (dy / len) * bend, cy + y + (dx / len) * bend], [cx + x + dx, cy + y + dy]], () => 5.4, 8);
  }
  const furrows = [-0.74, -0.3, 0.2, 0.66].map((u) =>
    [[cx - rx * 0.1 + u * rx * 0.1, cy - ry], [cx + u * rx * 0.86, cy - ry * 0.6], [cx + u * rx * 1.12, cy + ry * 0.04], [cx + u * rx * 0.86, cy + ry * 0.66], [cx + u * rx * 0.2, cy + ry]],
  );
  return mould("cantalupo", outline, { at: [cx, cy], shade: INK.cuero, lit: INK.arcilla, f: 0.93 }, [
    ink(net, INK.cream),
    ink(furrows.map((p) => swell(p, 20)).join(""), INK.olivo),
    ink(furrows.map((p) => swell(p.map(([x, y]) => [x + 9, y + 3]), 4)).join(""), INK.brote),
    ink(dots(r, 130, [cx - rx, cy - ry, cx + rx, cy + ry], [1.6, 3]), INK.cuero),
  ].join(""));
}

/** The cut face: rind, the green line under it, flesh and the seed hollow. */
function half_(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0, jitter = 0.01) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.95, { count: 14, jitter, r }));
  let seeds = "";
  let strings = "";
  for (let i = 0; i < 34; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * R * 0.33;
    seeds += pip(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.92, 24, 12, (a * 180) / Math.PI + 90 + (r() - 0.5) * 70);
  }
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + r() * 0.3;
    strings += brush([[cx + Math.cos(a) * R * 0.42, cy + Math.sin(a) * R * 0.4], [cx + Math.cos(a + 0.4) * R * 0.2, cy + Math.sin(a + 0.4) * R * 0.19], [cx, cy]], [8, 3], 14);
  }
  return [
    ink(ring(1, 14, 22), INK.siena),
    ink(ring(1), INK.arcilla),
    ink(ring(0.93), INK.lima),
    ink(ring(0.87), INK.oro),
    ink(ring(0.76), INK.naranja),
    ink(ring(0.47, 0, 0, 0.09), INK.teja),
    ink(strings, INK.oro),
    ink(seeds, INK.cream),
    ink(disc(r, cx - 96, cy - 52, 5) + disc(r, cx - 78, cy - 76, 6) + disc(r, cx - 52, cy - 92, 4.5), INK.paja),
  ].join("");
}
