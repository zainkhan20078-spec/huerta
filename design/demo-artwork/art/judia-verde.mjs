// Judía verde: round green pods lying loosely crossed, one split to show its small slim beans.
// Narrower and more uniform than the flat, striped judía perona.
import { INK } from "../lib/inks.mjs";
import { podShape, podStalk } from "../lib/pods.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    // [stalk end, bend, tip, tone]  lowest first
    const pods = [
      [[452, 58], [556, 214], [700, 318], 1],
      [[590, -4], [660, 176], [818, 300], 0],
      [[452, 262], [600, 168], [826, 116], 2],
      [[500, 6], [608, 112], [612, 330], 0],
      [[722, 4], [806, 154], [736, 392], 1],
      [[392, 168], [556, 74], [756, 44], 2],
    ];
    const tones = [[INK.hoja, INK.lima, INK.verde], [INK.olivo, INK.pera, INK.verde], [INK.verde, INK.hoja, INK.bosque]];
    return [...pods.map((p, i) => pod(r, `pod${i}`, p.slice(0, 3), tones[p[3]])), split(r, [[512, 494], [648, 456], [808, 440]])].join("");
  },
};

export default art;

function tail(pod) {
  const end = pod.at(1);
  return brush([[end.x - end.tx * 8, end.y - end.ty * 8], [end.x + end.tx * 24, end.y + end.ty * 24], [end.x + end.tx * 34 - end.ty * 18, end.y + end.ty * 34 + end.tx * 18]], [9, 2.4], 12);
}

function pod(r, id, line, [fill, lit, shade]) {
  const jit = () => (r() - 0.5) * 16;
  const curve = [line[0], [line[1][0] + jit(), line[1][1] + jit()], line[2]];
  const shape = podShape(curve, 54, { bumps: 6, depth: 0.2, tipStart: 0.1, tipEnd: 0.2 });
  return [
    ink(podShape(curve.map(([x, y]) => [x + 9, y + 14]), 54).d, INK.key, 'opacity="0.36"'),
    ink(shape.d, fill),
    inside(id, shape.d, ink(shape.band(-0.42, 17), lit) + ink(shape.band(0.62, 20), shade)),
    ink(tail(shape), fill),
    podStalk(shape, INK.olivo, 0.7),
  ].join("");
}

/** Opened along the seam: a pale lining and a row of small slim beans lying end to end. */
function split(r, line) {
  const outer = podShape(line, 84, { tipStart: 0.14, tipEnd: 0.18 });
  const inner = podShape(line.map(([x, y]) => [x, y - 3]), 50, { tipStart: 0.2, tipEnd: 0.22 });
  let beans = "";
  for (let i = 0; i < 5; i++) {
    const p = inner.at(0.17 + i * 0.165);
    const rot = (Math.atan2(p.ty, p.tx) * 180) / Math.PI;
    beans += ink(smooth(oval(p.x + 2, p.y + 3, 25, 13, { count: 9, rot, r })), INK.verde) + ink(smooth(oval(p.x, p.y, 23, 12, { count: 9, rot, r })), INK.brote);
  }
  return [
    ink(podShape(line.map(([x, y]) => [x + 10, y + 16]), 84).d, INK.key, 'opacity="0.36"'),
    ink(outer.d, INK.hoja),
    inside("split", outer.d, ink(outer.band(0.66, 22), INK.verde) + ink(outer.band(-0.7, 14), INK.lima)),
    ink(inner.d, INK.lima),
    beans,
    ink(tail(outer), INK.hoja),
    podStalk(outer, INK.olivo, 1),
  ].join("");
}
