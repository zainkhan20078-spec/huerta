// Judía perona: broad flat pods, few and large, with the seeds showing as bumps.
import { INK } from "../lib/inks.mjs";
import { closedPod, podShape } from "../lib/pods.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.rosa,
  draw(r) {
    const flat = { fill: INK.hoja, lit: INK.lima, shade: INK.verde, seam: INK.brote, bumps: 6, depth: 0.07, tipStart: 0.1, tipEnd: 0.14 };
    const pods = [
      [[[456, 36], [520, 190], [498, 330], [428, 452]], 108],
      [[[576, 18], [654, 180], [650, 340], [574, 500]], 118],
      [[[704, 24], [800, 180], [810, 330], [760, 470]], 108],
    ];
    const bumps = pods.map(([line, width], k) => {
      const pod = podShape(line, width, flat);
      let d = "";
      for (let i = 0; i < 6; i++) {
        const p = pod.at((i + 0.5) / 6);
        d += brush([[p.x - 16, p.y - 8 + r() * 4], [p.x + 8, p.y - 2], [p.x + 14, p.y + 20]], (t) => 13 * Math.sin(Math.PI * t), 12);
      }
      return inside(`perona-bumps${k}`, pod.d, ink(d, INK.olivo, 'opacity="0.85"'));
    });
    const split = [[398, 190], [516, 330], [630, 420], [800, 490]];
    const outer = podShape(split, 116, { tipStart: 0.1, tipEnd: 0.14 });
    const lining = podShape(split, 84, { tipStart: 0.14, tipEnd: 0.18 });
    let seeds = "";
    for (const t of [0.2, 0.36, 0.52, 0.68, 0.83]) {
      const p = outer.at(t);
      const P = (pts) => place(pts, [p.x, p.y], (Math.atan2(p.ty, p.tx) * 180) / Math.PI);
      const shape = smooth(P([[-30, -2], [-20, -22], [10, -26], [30, -8], [24, 18], [-6, 26], [-26, 14]]));
      seeds += ink(shape, INK.canela) + ink(smooth(P([[-24, -6], [-14, -20], [10, -22], [24, -8], [14, 8], [-12, 10]])), INK.cream);
    }
    return [
      ...pods.map(([line, width], k) => closedPod(`perona${k}`, line, width, flat) + bumps[k]),
      ink(brush(split.map(([x, y]) => [x + 10, y + 22]), (t) => 100 * Math.sin(Math.PI * (0.06 + t * 0.9))), INK.key, 'opacity="0.28"'),
      ink(outer.d, INK.verde),
      ink(lining.d, INK.brote),
      seeds,
    ].join("");
  },
};

export default art;
