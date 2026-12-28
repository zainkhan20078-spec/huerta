// Rúcula: long narrow leaves cut into deep rounded lobes, on fine pale stems.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, leaf, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.coral,
  draw() {
    // [stem foot, bend, tip, size, tone]
    const leaves = [
      [[660, 556], [540, 420], [380, 190], 1.0, 0], [[676, 556], [760, 380], [824, 130], 1.0, 0], [[664, 560], [592, 340], [492, 40], 1.14, 1],
      [[682, 560], [700, 350], [694, 8], 1.18, 1], [[654, 564], [520, 480], [362, 348], 0.86, 2], [[690, 564], [774, 470], [826, 330], 0.82, 2],
      [[668, 566], [602, 440], [560, 210], 0.92, 2], [[680, 566], [720, 440], [756, 250], 0.9, 0],
    ];
    const tones = [[INK.verde, INK.bosque], [INK.bosque, INK.umbria], [INK.hoja, INK.verde]];
    return [
      ...leaves.map(([foot, bend, tip, size, tone]) => blade(foot, bend, tip, size, tones[tone])),
      ink(brush([[640, 536], [672, 546], [704, 534]], () => 26), INK.paja),
    ].join("");
  },
};

export default art;

function blade(foot, bend, tip, size, [fill, shade]) {
  const midrib = [foot, bend, [(bend[0] + tip[0]) / 2, (bend[1] + tip[1]) / 2], tip];
  const along = spine(midrib, 90);
  // [where, how far out, how long] each lobe; the end lobe is the biggest
  const lobes = [[0.4, 40, 0.07], [0.55, 58, 0.075], [0.69, 64, 0.075], [0.9, 62, 0.14]];
  const half = (t) => {
    let h = t > 0.22 ? 9 : 4;
    for (const [at, out, len] of lobes) {
      const u = (t - at) / len;
      if (Math.abs(u) < 1) h = Math.max(h, out * size * Math.pow(1 - u * u, 0.55));
    }
    return t > 0.985 ? 0 : h;
  };
  const shape = leaf(midrib, half, { steps: 160 });
  const ribs = lobes
    .slice(0, 3)
    .flatMap(([at, out]) =>
      [1, -1].map((side) => {
        const p = along[Math.round((at - 0.05) * 90)];
        const q = along[Math.round((at + 0.03) * 90)];
        return brush([[p.x, p.y], [q.x - q.ty * out * size * 0.66 * side, q.y + q.tx * out * size * 0.66 * side]], [5, 1], 6);
      }),
    )
    .join("");
  return [
    ink(shape.d, fill),
    ink(shape.halfD(1), shade),
    ink(brush(midrib, [13, 2]), INK.brote),
    ink(ribs, INK.brote, 'opacity="0.8"'),
    ink(smooth([[foot[0] - 7, foot[1]], [foot[0], foot[1] + 16], [foot[0] + 7, foot[1]]]), INK.brote),
  ].join("");
}
