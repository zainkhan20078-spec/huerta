// Guisante en vaina: one pod split on its row of round peas, two still shut, and
// a curl of tendril.
import { INK } from "../lib/inks.mjs";
import { closedPod, podShape, podStalk } from "../lib/pods.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.cobalto,
  draw(r) {
    const open = [[392, 124], [516, 254], [650, 326], [830, 308]];
    const back = podShape(open.map(([x, y]) => [x, y - 6]), 222, { tipStart: 0.18, tipEnd: 0.24 });
    // the near valve hangs low, so each pea shows nearly whole
    const front = podShape([[404, 146], [478, 346], [640, 462], [826, 332]], 70, { tipStart: 0.16, tipEnd: 0.22 });
    const colours = { fill: INK.hoja, lit: INK.lima, shade: INK.verde, seam: INK.brote };

    let peas = "";
    for (const [i, t] of [0.19, 0.34, 0.5, 0.66, 0.81].entries()) {
      const p = back.at(t);
      const size = [44, 57, 62, 57, 44][i];
      const [x, y] = [p.x, p.y + 14];
      const shape = smooth(oval(x, y, size, size * 0.97, { count: 10, jitter: 0.02, r }));
      peas +=
        ink(smooth(oval(x + 8, y + 12, size, size, { count: 10, r })), INK.umbria, 'opacity="0.5"') +
        ink(shape, INK.hoja) +
        inside(`pea${i}`, shape, ink(smooth(oval(x - size * 0.16, y - size * 0.18, size * 0.92, size * 0.92, { count: 10, r })), INK.lima) + ink(smooth(oval(x - size * 0.34, y - size * 0.36, size * 0.3, size * 0.22, { count: 9, rot: -40, r })), INK.brote)) +
        ink(brush([[x - size * 0.2, y - size * 0.92], [x, y - size * 0.74], [x + size * 0.2, y - size * 0.92]], [6, 3], 12), INK.olivo);
    }

    return [
      closedPod("shut", [[520, 80], [624, 60], [736, 66], [840, 130]], 104, { ...colours, bumps: 5, depth: 0.1 }),
      ink(brush([[430, 130], [412, 62], [454, 20], [500, 34], [494, 74], [468, 66], [478, 46]], [10, 3], 80), INK.lima),
      // the opened half: its pale inside
      ink(back.d, INK.verde),
      ink(podShape(open, 186, { tipStart: 0.2, tipEnd: 0.26 }).d, INK.brote),
      // the white skin of the near side, between it and the far one
      ink(brush([[404, 146], [478, 330], [640, 438], [826, 332]], (t) => 84 * Math.sin(Math.PI * t), 60), INK.brote),
      peas,
      ink(front.d, INK.hoja),
      inside("front", front.d, ink(front.band(-0.4, 34), INK.lima) + ink(front.band(0.62, 36), INK.verde) + ink(front.band(0.08, 7), INK.brote)),
      podStalk(front, INK.olivo, 1.3),
    ].join("");
  },
};

export default art;
