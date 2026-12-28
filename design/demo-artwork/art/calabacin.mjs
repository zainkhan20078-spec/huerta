// Calabacín: a long dark marrow with pale flecks, still wearing its orange blossom,
// and two cut rounds showing the seed ring.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth, star } from "../lib/shapes.mjs";

const art = {
  ground: INK.ladrillo,
  draw(r) {
    const spineLine = [[414, 134], [508, 204], [600, 300], [668, 410], [742, 520]];
    // narrow and rounded where the flower sits, swelling towards the stalk end
    const width = (t) => (112 + 66 * Math.min(1, t * 1.6)) * Math.min(1, 0.6 + t * 6) - 74 * Math.max(0, t - 0.86) * 6;
    const body = brush(spineLine, width, 64);
    const stripe = (dx, dy, w) => brush(spineLine.map(([x, y]) => [x + dx, y + dy]), (t) => w * Math.sin(Math.PI * Math.min(0.94, t * 0.92 + 0.04)), 64);

    return [
      blossom(r),
      ink(body, INK.bosque),
      inside(
        "marrow",
        body,
        ink(stripe(30, -30, 52), INK.hoja) +
          ink(stripe(6, -6, 20), INK.verde) +
          ink(stripe(-44, 40, 58), INK.umbria) +
          ink(dots(r, 340, [330, 60, 830, 600], [1.8, 4.2]), INK.lima, 'opacity="0.85"') +
          ink(dots(r, 90, [330, 60, 830, 600], [1.6, 3]), INK.brote),
      ),
      // the stalk, cut square
      ink(brush([[738, 514], [762, 552], [770, 598]], [66, 44]), INK.oliva),
      ink(brush([[742, 522], [764, 556], [770, 600]], [16, 10]), INK.lima),
      round(r, 692, 118, 92),
      round(r, 776, 262, 74),
    ].join("");
  },
};

export default art;

function blossom(r) {
  const flower = smooth([
    [452, 150], [404, 84], [358, 58], [330, 8, 1], [306, 52], [262, 36], [214, 12, 1], [236, 62], [232, 96], [160, 108, 1],
    [234, 134], [268, 156], [240, 214, 1], [302, 196], [352, 182], [406, 196],
  ]);
  const ribs = [[[440, 160], [356, 96], [332, 24]], [[438, 166], [322, 92], [228, 28]], [[436, 172], [320, 132], [176, 108]], [[438, 178], [344, 168], [252, 204]]];
  return [
    ink(flower, INK.naranja),
    inside(
      "blossom",
      flower,
      ink(ribs.map((v) => brush(v, [54, 2])).join(""), INK.oro) + ink(ribs.map((v) => brush(v, [9, 1])).join(""), INK.oliva) + ink(dots(r, 70, [250, 40, 450, 200], [2, 3.6]), INK.teja),
    ),
    ink(smooth(star(428, 154, 6, 52, 24, 195, r)), INK.hoja),
  ].join("");
}

function round(r, cx, cy, radius) {
  let seeds = "";
  let flesh = "";
  for (let i = 0; i < 3; i++) {
    const mid = -1.57 + (i * Math.PI * 2) / 3;
    flesh += brush([[cx, cy], [cx + Math.cos(mid) * radius * 0.3, cy + Math.sin(mid) * radius * 0.3], [cx + Math.cos(mid) * radius * 0.56, cy + Math.sin(mid) * radius * 0.56]], [radius * 0.08, radius * 0.34], 14);
    for (let k = 0; k < 8; k++) {
      const a = mid + (k / 7 - 0.5) * 1.5;
      const f = 0.54 - Math.abs(k - 3.5) * 0.02 + (k % 2) * 0.08;
      seeds += smooth(oval(cx + Math.cos(a) * radius * f, cy + Math.sin(a) * radius * f, radius * 0.075, radius * 0.05, { count: 6, rot: (a * 180) / Math.PI, r }));
    }
  }
  const ring = (f) => smooth(oval(cx, cy, radius * f, radius * f * 0.97, { count: 11, jitter: 0.014, r }));
  return [
    ink(smooth(oval(cx + 9, cy + 15, radius, radius * 0.97, { count: 11, r })), INK.umbria),
    ink(ring(1), INK.verde),
    ink(ring(0.87), INK.cream),
    ink(flesh, INK.brote),
    ink(seeds, INK.paja),
    ink(dots(r, 24, [cx - 20, cy - 20, cx + 20, cy + 20], [2, 3.4]), INK.oliva),
  ].join("");
}
