// Maracuyá: a wrinkled purple passion fruit, its passion flower behind with the ring of
// banded threads, and a half full of golden pulp and black seeds.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, mould, packed, pip, polar, stroke, swell } from "../fruit-kit.mjs";

const art = {
  ground: INK.coral,
  draw(r) {
    return [
      foliage([[620, 150], [520, 118], [440, 30], [446, -30]], pointed(56, 0.85), { side: -1, width: 6 }),
      foliage([[650, 140], [740, 130], [806, 60], [850, -30]], pointed(52, 0.85), { side: 1, width: 6 }),
      flower(r, 620, 150, 142),
      fruit(r, 748, 336, 112),
      half(r, 616, 446, 138),
    ].join("");
  },
};

export default art;

/** Ten pale tepals, a crown of banded filaments and the stacked heart of the flower. */
function flower(r, cx, cy, R) {
  const at = polar(cx, cy, R);
  let tepals = "";
  let inner = "";
  for (let i = 0; i < 10; i++) {
    const a = i * 36 - 8;
    const shape = smooth([[...at(a, 0.16), 1], at(a - 17, 0.62), at(a - 9, 0.92), [...at(a, 1.04), 1], at(a + 9, 0.92), at(a + 17, 0.62)]);
    if (i % 2) tepals += shape;
    else inner += shape;
  }
  let dark = "";
  let light = "";
  let tips = "";
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * 360 + r() * 3;
    const reach = 0.7 + r() * 0.1;
    dark += brush([at(a, 0.14), at(a + 2, 0.42)], [7, 5], 6);
    light += brush([at(a + 2, 0.42), at(a + 3, 0.54)], [5, 5], 4);
    tips += brush([at(a + 3, 0.54), at(a + 6, reach)], [5, 2], 6);
  }
  return [
    ink(tepals, INK.lavanda),
    ink(inner, INK.paper),
    ink(dark, INK.ciruela),
    ink(light, INK.paper),
    ink(tips, INK.violeta),
    ink(disc(r, cx, cy, R * 0.17), INK.brote),
    ink([10, 80, 150, 225, 300].map((a) => brush([[cx, cy], at(a, 0.3)], [8, 6]) + disc(r, ...at(a, 0.33), 15, 8, { rot: a + 90 })).join(""), INK.oro),
    ink([-90, 30, 150].map((a) => brush([[cx, cy], at(a, 0.21)], [8, 7]) + disc(r, ...at(a, 0.23), 10)).join(""), INK.aceite),
    ink(disc(r, cx, cy, R * 0.08), INK.hoja),
  ].join("");
}

function fruit(r, cx, cy, R) {
  const outline = oval(0, 0, R, R * 1.06, { count: 14, jitter: 0.014, r });
  let creases = "";
  let ridges = "";
  for (const [x, y] of packed(r, (x, y) => (x / R) ** 2 + (y / R) ** 2 < 0.8, [-R, -R, R, R], 40)) {
    if (x + y < -30) continue;
    const a = r() * Math.PI;
    const line = [[cx + x - Math.cos(a) * 15, cy + y - Math.sin(a) * 15], [cx + x + Math.sin(a) * 6, cy + y - Math.cos(a) * 6], [cx + x + Math.cos(a) * 15, cy + y + Math.sin(a) * 15]];
    creases += swell(line, 5);
    ridges += swell(line.map(([px, py]) => [px + 5, py + 6]), 3);
  }
  return [
    mould("passion", outline, { at: [cx, cy], shade: INK.ciruela, lit: INK.vino, f: 0.92 }, [
      ink(disc(r, cx - 30, cy - 32, R * 0.52, R * 0.48, { jitter: 0.12, count: 12 }), INK.violeta, 'opacity="0.55"'),
      ink(ridges, INK.violeta),
      ink(creases, INK.ciruela),
      ink(dots(r, 90, [cx - R, cy - R, cx + R, cy + R], [1.5, 2.4]), INK.lila),
      ink(glint(r, cx, cy, R, R, { from: 186, to: 252, at: 0.74, count: 30, size: 4.4 }), INK.lila),
    ].join("")),
    stroke([[cx, cy - R * 1.02], [cx + 8, cy - R * 1.2], [cx + 24, cy - R * 1.28]], [17, 12], INK.olivo),
  ].join("");
}

function half(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0, jitter = 0.01) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.92, { count: 14, jitter, r }));
  let gel = "";
  let seeds = "";
  let shine = "";
  for (const [x, y] of packed(r, (x, y) => (x / (R * 0.66)) ** 2 + (y / (R * 0.59)) ** 2 < 1, [-R, -R, R, R], 33)) {
    const rot = (Math.atan2(y, x) * 180) / Math.PI - 90 + (r() - 0.5) * 60;
    gel += disc(r, cx + x, cy + y, 18, 17, { jitter: 0.16 });
    seeds += pip(cx + x, cy + y, 23, 15, rot);
    shine += disc(r, cx + x - 5, cy + y - 6, 3.4);
  }
  return [
    ink(ring(1, 13, 20), INK.ciruela),
    ink(ring(1), INK.vino),
    ink(ring(0.92), INK.cream),
    ink(ring(0.77, 0, 0, 0.035), INK.naranja),
    ink(ring(0.68, 0, 0, 0.05), INK.oro),
    ink(gel, INK.paja),
    ink(seeds, INK.key),
    ink(shine, INK.paper),
  ].join("");
}
