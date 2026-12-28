// Haba: long, thick, lumpy pods, one split on its big flat beans in their white
// down. The beans are flat and huge where peas are small and round.
import { INK } from "../lib/inks.mjs";
import { closedPod, podShape, podStalk } from "../lib/pods.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.vino,
  draw(r) {
    const open = [[428, 40], [488, 220], [588, 340], [770, 438]];
    const outer = podShape(open, 196, { bumps: 4, depth: 0.16, tipStart: 0.16, tipEnd: 0.18 });
    const lining = podShape(open, 156, { bumps: 4, depth: 0.14, tipStart: 0.18, tipEnd: 0.2 });
    const colours = { fill: INK.olivo, lit: INK.salvia, shade: INK.verde, seam: INK.lima, bumps: 4, depth: 0.2 };

    let beans = "";
    for (const [i, t] of [0.2, 0.41, 0.62, 0.81].entries()) {
      const p = outer.at(t);
      const rot = (Math.atan2(p.ty, p.tx) * 180) / Math.PI;
      const P = (pts) => place(pts, [p.x, p.y], rot, [0.9, 1.08, 1.06, 0.82][i]);
      const shape = smooth(P([[-58, -8], [-46, -44], [-6, -54], [42, -46], [60, -10], [52, 34], [18, 52], [-30, 48], [-56, 24]]));
      beans +=
        ink(smooth(P([[-62, -4], [-48, -46], [-4, -56], [48, -46], [66, -4], [58, 44], [18, 62], [-34, 56], [-62, 30]])), INK.salvia) +
        ink(shape, INK.oliva) +
        inside(`bean${i}`, shape, ink(smooth(P([[-52, -12], [-40, -42], [-4, -50], [36, -42], [50, -14], [34, 18], [-6, 30], [-40, 20]])), INK.lima) + ink(smooth(P([[-36, -30], [-10, -42], [18, -36], [0, -26], [-24, -20]])), INK.brote)) +
        // the dark eye where it joined the pod
        ink(brush(P([[-52, -20], [-58, 0], [-52, 22]]), (u) => 5 + 8 * Math.sin(Math.PI * u), 14), INK.nogal);
    }

    return [
      closedPod("shut1", [[558, 30], [690, 74], [770, 180], [834, 330]], 122, colours),
      closedPod("shut2", [[520, 66], [626, 140], [690, 242], [704, 330]], 104, { ...colours, fill: INK.verde, shade: INK.bosque }),
      ink(outer.d, INK.verde),
      inside("open-skin", outer.d, ink(outer.band(-0.82, 30), INK.olivo)),
      ink(lining.d, INK.cream),
      inside("down", lining.d, ink(dots(r, 240, [380, 40, 800, 470], [2, 4.6]), INK.paper) + ink(lining.band(0.82, 30), INK.salvia)),
      beans,
      podStalk(outer, INK.olivo, 1.3),
    ].join("");
  },
};

export default art;
