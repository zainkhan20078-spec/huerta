// Canónigos: loose rosettes of many narrow, tongue-shaped leaves, soft and
// overlapping, held together at a little root.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.paja,
  draw(r) {
    // [x, y, size, turn]  back to front
    const rosettes = [
      [690, 82, 1.0, 24],
      [384, 112, 0.94, -10],
      [740, 424, 0.98, 4],
      [526, 190, 1.36, 38],
      [650, 362, 1.3, -20],
    ];
    return rosettes.map(([x, y, s, turn]) => rosette(r, [x, y], s, turn)).join("");
  },
};

export default art;

function rosette(r, at, scale, turn) {
  const leaf = (a, len, w, fill, fold) => {
    const P = (pts) => place(pts, at, a);
    const lean = (r() - 0.5) * w * 0.8;
    // a long tongue: narrow neck, widest near the blunt round end
    const shape = [[-5, 0], [w * 0.3 + lean * 0.1, -len * 0.3], [w * 0.78 + lean * 0.5, -len * 0.6], [w + lean, -len * 0.82], [w * 0.62 + lean, -len * 0.99], [lean, -len * 1.04], [-w * 0.66 + lean, -len * 0.97], [-w * 0.98 + lean, -len * 0.8], [-w * 0.72 + lean * 0.5, -len * 0.58], [-w * 0.3, -len * 0.28]];
    return (
      ink(smooth(P(shape.map(([x, y]) => [x + 7, y - 4]))), INK.umbria, 'opacity="0.4"') +
      ink(smooth(P(shape)), fill) +
      ink(smooth(P([[0, -len * 0.14], [w * 0.2, -len * 0.34], [w * 0.74 + lean, -len * 0.72], [w * 0.5 + lean, -len * 0.95], [lean, -len * 0.99]])), fold) +
      ink(brush(P([[0, -2], [lean * 0.25, -len * 0.4], [lean * 0.8, -len * 0.82]]), [5, 1]), INK.lima)
    );
  };
  const ring = (count, offset, len, w, tones) =>
    Array.from({ length: count }, (_, i) => leaf(turn + offset + (i * 360) / count + (r() - 0.5) * 16, (len + r() * 24) * scale, (w + r() * 5) * scale, ...tones[i % tones.length])).join("");

  return [
    ring(6, 0, 122, 27, [[INK.verde, INK.bosque], [INK.bosque, INK.umbria]]),
    ring(5, 32, 90, 23, [[INK.hoja, INK.verde], [INK.verde, INK.bosque]]),
    ring(4, 8, 54, 16, [[INK.hoja, INK.verde]]),
    ink(brush([[at[0], at[1] - 2], [at[0] + 5 * scale, at[1] + 14 * scale], [at[0] - 2 * scale, at[1] + 30 * scale]], [13, 2], 8), INK.cream),
    ink(brush([[at[0] + 2, at[1]], [at[0] + 18 * scale, at[1] + 16 * scale]], [5, 1], 4), INK.cream),
  ].join("");
}
