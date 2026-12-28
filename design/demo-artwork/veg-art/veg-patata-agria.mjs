// Patata Agria, the frying potato: long, with a rough netted yellow skin, lying loose, and a few
// sticks already cut to show the deep yellow that sets it apart.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { lifted, pip, plated } from "../veg-lib.mjs";

// about twice as long as it is thick, never waisted
const LONG = [
  [-212, -6], [-190, -58], [-134, -92], [-56, -100], [28, -108], [110, -102], [176, -74], [214, -20], [206, 34],
  [166, 76], [90, 96], [8, 98], [-72, 90], [-148, 76], [-198, 40],
];

const art = {
  ground: INK.verde,
  draw(r) {
    return [
      potato(r, "back", [716, 214], 66, 0.86),
      potato(r, "front", [504, 184], -34, 1.04),
      potato(r, "low", [704, 352], 14, 0.72),
      sticks(r),
    ].join("");
  },
};

export default art;

function potato(r, id, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const rough = LONG.map(([x, y]) => [x + (r() - 0.5) * 10, y + (r() - 0.5) * 12]);
  const body = smooth(P(rough));
  const box = [at[0] - 230 * scale, at[1] - 200 * scale, at[0] + 230 * scale, at[1] + 200 * scale];
  // shallow eyes: a short crease with one bud at its end, only a little darker than the skin.
  // (A pair of buds under the crease reads as a face.)
  let eyes = "";
  let shadows = "";
  for (const [ex, ey, turn] of [[-140, -16, -58], [-52, 34, 26], [30, -48, -34], [112, 18, 74], [160, -30, 40], [-8, 4, -16]]) {
    const E = (pts) => place(pts, P([[ex, ey]])[0], rot + turn);
    eyes += brush(E([[-16, 2], [-2, -5], [14, 1]]), (t) => 6.5 * Math.sin(Math.PI * t) + 0.8, 14);
    eyes += pip(...E([[13, 0]])[0], 4, 3.4);
    shadows += brush(E([[-11, 6], [0, 3], [10, 7]]), (t) => 6 * Math.sin(Math.PI * t), 10);
  }
  // russet islands where the skin has roughened
  const island = (x, y, rx, ry) => smooth(P(oval(x, y, rx, ry, { count: 17, jitter: 0.32, r })));
  return plated(
    `agria-${id}`,
    body,
    INK.cuero,
    ink(smooth(P(lifted(rough, 0.93, 0.88, -10, -12))), INK.arcilla) +
      ink(island(-118, -30, 46, 30) + island(72, 44, 64, 30) + island(140, -46, 36, 24), INK.canela) +
      ink(smooth(P(oval(-40, -52, 100, 30, { count: 13, jitter: 0.24, r }))), INK.paja, 'opacity="0.75"') +
      ink(dots(r, 210, box, [1.6, 3.4]), INK.cuero) +
      ink(dots(r, 110, box, [1.8, 3.8], (x, y) => Math.max(0, (x - at[0]) / 190 + (y - at[1]) / 120 - 0.2)), INK.siena) +
      ink(shadows, INK.canela) +
      ink(eyes, INK.siena),
  );
}

/** Cut for chips: square sticks, skin left on the odd end. */
function sticks(r) {
  // [centre x, y, turn, length]
  const lie = [[622, 446, -24, 196], [700, 466, 12, 186], [648, 522, -6, 206], [760, 508, -38, 172]];
  return lie
    .map(([x, y, turn, len], i) => {
      const P = (pts) => place(pts, [x, y], turn);
      const h = len / 2;
      const block = (dx, dy, t) => smooth(P([[-h + dx, -t + dy, 1], [h + dx, -t + dy, 1], [h + dx, t + dy, 1], [-h + dx, t + dy, 1]]));
      let dew = "";
      for (let k = 0; k < 7; k++) dew += pip(...P([[-h * 0.8 + k * h * 0.26, (r() - 0.5) * 16]])[0].slice(0, 2), 3.4, 2.6);
      return [
        ink(block(9, 13, 22), INK.ocre),
        ink(block(0, 0, 22), INK.oro),
        ink(block(-3, -6, 13), INK.paja),
        ink(dew, INK.cream),
        i % 2 ? ink(brush(P([[h - 4, -20], [h + 4, 0], [h - 4, 20]]), [13, 13]), INK.canela) : "",
      ].join("");
    })
    .join("");
}
