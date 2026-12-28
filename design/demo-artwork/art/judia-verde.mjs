// Judía verde: slender round pods, many, gathered into a bundle with a band of
// paper; each ends in a fine curled tail.
import { INK } from "../lib/inks.mjs";
import { podShape, podStalk } from "../lib/pods.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    // [stalk end, bend, tail]
    const beans = [
      [[470, 40], [566, 280], [800, 490]], [[526, 8], [626, 240], [836, 438]], [[410, 92], [510, 330], [746, 530]], [[590, -10], [700, 170], [850, 370]],
      [[438, 66], [486, 320], [700, 560]], [[498, 24], [590, 262], [812, 462]], [[562, 2], [628, 218], [852, 404]], [[392, 130], [524, 326], [782, 510]],
      [[484, 34], [582, 300], [760, 516]], [[540, 12], [662, 214], [846, 420]], [[454, 58], [560, 312], [790, 500]],
    ];
    const tones = [[INK.hoja, INK.lima, INK.verde], [INK.olivo, INK.lima, INK.bosque], [INK.verde, INK.hoja, INK.bosque]];
    return [
      ...beans.map(([a, b, c], i) => {
        const [fill, lit, shade] = tones[i % 3];
        const jit = () => (r() - 0.5) * 24;
        const line = [a, [(a[0] + b[0]) / 2 + jit(), (a[1] + b[1]) / 2 + jit()], [b[0] + jit(), b[1] + jit()], c];
        const pod = podShape(line, 42, { bumps: 7, depth: 0.14, tipStart: 0.08, tipEnd: 0.22 });
        const end = pod.at(1);
        const tail = brush([[end.x - end.tx * 8, end.y - end.ty * 8], [end.x + end.tx * 22, end.y + end.ty * 22], [end.x + end.tx * 30 - end.ty * 18, end.y + end.ty * 30 + end.tx * 18]], [8, 2], 12);
        return ink(podShape(line.map(([x, y]) => [x + 8, y + 12]), 42).d, INK.key, 'opacity="0.3"') + ink(pod.d, fill) + inside(`verde${i}`, pod.d, ink(pod.band(-0.4, 13), lit) + ink(pod.band(0.62, 15), shade)) + ink(tail, fill) + podStalk(pod, INK.olivo, 0.62);
      }),
      // the paper band
      ink(smooth([[500, 282, 1], [600, 250], [690, 214, 1], [732, 282, 1], [636, 320], [544, 356, 1]]), INK.cream),
      ink(brush([[516, 312], [620, 276], [712, 244]], () => 9) + brush([[534, 340], [636, 302], [726, 270]], () => 9), INK.coral),
    ].join("");
  },
};

export default art;
