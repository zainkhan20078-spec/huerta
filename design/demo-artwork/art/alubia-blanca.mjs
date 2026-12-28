// Alubia blanca: the plain white kidney bean, still lying in its dry straw pod.
import { INK } from "../lib/inks.mjs";
import { podShape, podStalk } from "../lib/pods.mjs";
import { ink, inside } from "../lib/print.mjs";
import { kidney } from "../lib/pulses.mjs";
import { brush } from "../lib/shapes.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    const white = { skin: INK.paja, lit: INK.paper, scar: INK.canela };
    return [
      dryPod(r, "back", [[520, 24], [650, 70], [744, 170], [842, 300]], 138, 4, white),
      dryPod(r, "front", [[404, 92], [452, 270], [580, 374], [790, 406]], 172, 5, white),
      ...[[706, 214, 34, 1.0], [488, 456, -30, 1.1], [620, 494, 12, 1.14], [752, 478, -56, 1.04], [398, 250, 68, 0.9]].map(([x, y, rot, s], i) => kidney(r, `loose${i}`, [x, y], rot, s, white)),
    ].join("");
  },
};

export default art;

/** A papery pod split along its length, the beans still in a row. */
function dryPod(r, id, line, width, count, colours) {
  const outer = podShape(line, width, { tipStart: 0.12, tipEnd: 0.16 });
  const inner = podShape(line, width * 0.74, { tipStart: 0.16, tipEnd: 0.2 });
  let beans = "";
  for (let i = 0; i < count; i++) {
    const p = outer.at(0.16 + (i * 0.7) / (count - 1));
    beans += kidney(r, `${id}-bean${i}`, [p.x, p.y], (Math.atan2(p.ty, p.tx) * 180) / Math.PI + (r() - 0.5) * 16, (width / 190) * (i % (count - 1) ? 1.06 : 0.92), colours);
  }
  return [
    ink(brush(line.map(([x, y]) => [x + 10, y + 18]), (t) => width * Math.sin(Math.PI * (0.08 + t * 0.86))), INK.key, 'opacity="0.26"'),
    ink(outer.d, INK.arcilla),
    inside(`${id}-husk`, outer.d, ink(outer.band(0.72, width * 0.22), INK.cuero) + ink(outer.band(-0.78, width * 0.14), INK.paja)),
    ink(inner.d, INK.canela),
    beans,
    podStalk(outer, INK.cuero, 1.2),
  ].join("");
}
