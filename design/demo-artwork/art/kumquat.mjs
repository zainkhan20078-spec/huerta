// Kumquat: olive-sized oval citrus, many to a twig among small dark leaves. Two are
// sliced to show they really are tiny oranges.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth, star } from "../lib/shapes.mjs";
import { disc, mould, polar, stroke } from "../lib/fruit.mjs";

const OVAL = [[0, -66], [30, -58], [46, -28], [48, 14], [36, 50], [0, 68], [-36, 50], [-48, 14], [-46, -28], [-30, -58]];

// [x, y, tilt, scale, the point on the twig it hangs from]
const FRUIT = [
  [650, 176, -8, 0.96, [648, 72]],
  [728, 222, 12, 1.0, [724, 62]],
  [512, 202, 16, 0.98, [528, 92]],
  [592, 262, 4, 1.08, [590, 86]],
  [786, 330, -14, 1.06, [748, 56]],
  [506, 322, 24, 1.06, [528, 92]],
  [682, 318, -20, 1.12, [648, 72]],
  [578, 390, -4, 1.08, [590, 86]],
  [722, 418, 10, 1.04, [724, 62]],
];

const art = {
  ground: INK.lavanda,
  draw(r) {
    const leaf = (mid, width, side) => foliage(mid, pointed(width, 0.86), { side, width: 5, fill: INK.verde, shade: INK.bosque });
    return [
      leaf([[520, 88], [456, 32], [378, 28], [300, 86]], 44, -1),
      leaf([[612, 82], [574, 10], [506, -24], [420, -18]], 40, 1),
      leaf([[680, 70], [700, -4], [760, -36], [840, -30]], 40, 1),
      leaf([[748, 56], [810, 78], [844, 140], [846, 224]], 42, -1),
      leaf([[560, 90], [500, 134], [430, 140], [360, 108]], 34, 1),
      stroke([[840, 34], [736, 58], [628, 76], [520, 94], [470, 112]], [28, 11], INK.siena),
      ...FRUIT.map(([x, y, , , from]) => stroke([from, [(from[0] + x) / 2 + 8, (from[1] + y) / 2 - 20], [x, y - 58]], [9, 6], INK.aceite)),
      ...FRUIT.map((f, i) => kumquat(r, i, f)),
      leaf([[664, 76], [620, 130], [616, 180], [640, 232]], 26, -1),
      slice(r, 622, 512, 68),
      slice(r, 752, 524, 62),
    ].join("");
  },
};

export default art;

function kumquat(r, i, [x, y, tilt, scale]) {
  const eye = [x - Math.sin((tilt * Math.PI) / 180) * 62 * scale, y + Math.cos((tilt * Math.PI) / 180) * 62 * scale];
  return [
    mould(`kumquat-${i}`, OVAL, { at: [x, y], rot: tilt, scale, shade: INK.teja, lit: INK.naranja, f: 0.9, dx: -9, dy: -10 }, [
      ink(dots(r, 24, [x - 44, y - 60, x + 44, y + 60], [1.6, 2.8], (px, py) => Math.max(0, (px - x) / 50 + (py - y) / 70)), INK.teja),
      ink(glint(r, x, y, 46 * scale, 64 * scale, { from: 180, to: 250, at: 0.66, count: 18, size: 4, rot: tilt }), INK.paja),
    ].join("")),
    ink(smooth(star(x + Math.sin((tilt * Math.PI) / 180) * 62 * scale, y - Math.cos((tilt * Math.PI) / 180) * 62 * scale, 5, 14, 7, -90 + tilt, r)), INK.aceite),
    ink(disc(r, eye[0], eye[1], 4.5), INK.siena),
  ].join("");
}

function slice(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.94, { count: 11, jitter: 0.012, r }));
  const at = polar(cx, cy, R, R * 0.94);
  let segments = "";
  let seeds = "";
  for (let i = 0; i < 6; i++) {
    const a = -90 + i * 60;
    segments += smooth([[...at(a + 30, 0.14), 1], at(a + 7, 0.44), at(a + 10, 0.66), at(a + 30, 0.72), at(a + 50, 0.66), at(a + 53, 0.44)]);
    if (i % 3 === 0) seeds += disc(r, ...at(a + 30, 0.34), 9, 6, { rot: a + 30 });
  }
  return [
    ink(ring(1, 8, 13), INK.ladrillo),
    ink(ring(1), INK.naranja),
    ink(ring(0.86), INK.cream),
    ink(segments, INK.oro),
    inside("kumquat-slice", ring(0.72), ink([0, 1, 2, 3, 4, 5].map((i) => brush([at(-60 + i * 60, 0.22), at(-60 + i * 60, 0.62)], [3, 8])).join(""), INK.naranja)),
    ink(seeds, INK.cream),
    ink(disc(r, cx, cy, 9), INK.cream),
  ].join("");
}
