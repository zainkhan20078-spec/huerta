// Pimiento Choricero: dried, deep mahogany and leathery, strung up in a ristra by the stalks.
// Nothing fresh looks like this.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated, stalk } from "../lib/veg.mjs";

// hanging from the origin: broad shoulders, then tapering to a blunt point; a little uneven
// because the skin has shrunk
const DRIED = [
  [-4, 12], [28, 6], [52, 20], [60, 52], [52, 80], [58, 108], [44, 150], [30, 196], [20, 232], [6, 250, 1],
  [-10, 236], [-24, 200], [-40, 158], [-52, 116], [-46, 90], [-60, 58], [-52, 22], [-30, 6],
];

const art = {
  ground: INK.lavanda,
  draw(r) {
    const string = [[782, -40], [700, 44], [654, 150], [632, 270], [624, 380]];
    // [x, y on the string, swing, size], back ones first
    const hung = [
      [718, 24, -66, 0.94], [690, 66, 62, 0.98], [664, 126, -48, 1.06], [654, 162, 50, 1.06],
      [636, 248, -38, 1.1], [630, 284, 30, 1.08], [626, 338, -4, 1.12],
    ];
    return [
      ink(brush(string, [15, 13], 40), INK.nogal),
      ...hung.map(([x, y, swing, size], i) => dried(r, i, [x, y], swing, size)),
      // the twine round the bunched stalks
      ink(brush(string.slice(0, 4).map(([x, y]) => [x + 2, y]), [17, 14], 40), INK.cuero),
      ...hung.map(([x, y], i) => ink(brush([[x - 26, y - 6 + (i % 2) * 10], [x + 2, y + 8], [x + 30, y - 8]], [13, 10]), INK.cuero) + ink(brush([[x - 22, y - 9 + (i % 2) * 10], [x + 2, y + 4], [x + 26, y - 10]], [4, 3]), INK.arcilla)),
    ].join("");
  },
};

export default art;

function dried(r, i, at, swing, size) {
  const flip = i % 2 ? 1 : -1;
  const P = (pts) => place(pts.map(([x, y, c]) => [x * flip, y + 26, c]), at, swing, size);
  const body = smooth(P(DRIED));
  const fold = (pts, w) => brush(P(pts), (t) => w * size * Math.sin(Math.PI * t) + 1, 24);
  const [c] = P([[0, 120]]);
  // neighbours alternate brighter and darker so each pepper keeps its own outline
  const tone = [[INK.carmin, INK.rojo, INK.coral], [INK.granate, INK.carmin, INK.coral]][i % 2];
  return [
    // a thin dark copy behind parts this one from the pepper it lies on
    ink(smooth(place(DRIED.map(([x, y, c]) => [x * flip * 1.1, y * 1.03 + 26, c]), [at[0] + 5, at[1] + 7], swing, size)), INK.vino),
    plated(
      `choricero-${i}`,
      body,
      INK.vino,
      ink(smooth(P(lifted(DRIED, 0.84, 0.93, -9, 4))), tone[0]) +
        // long shrunken folds: a dull gleam on one wall of each
        ink(fold([[-10, 34], [10, 100], [-4, 170], [4, 232]], 16) + fold([[34, 40], [30, 100], [34, 150]], 10), INK.vino) +
        ink(fold([[-32, 40], [-18, 92], [-28, 150]], 17) + fold([[16, 48], [30, 92], [16, 150]], 9), tone[1]) +
        ink(glint(r, c[0], c[1], 54 * size, 110 * size, { from: 150, to: 240, at: 0.66, band: 0.1, count: 22, size: 4.6, rot: swing }), tone[2]) +
        ink(dots(r, 30, [c[0] - 120, c[1] - 140, c[0] + 120, c[1] + 140], [1.8, 3]), INK.siena),
    ),
    stalk([at, P([[flip * 14, -8]])[0], P([[flip * 4, 16]])[0]], [13, 20], INK.aceite, INK.oliva),
    ink(smooth(P([[-28, 18], [-10, 2], [12, 4], [30, 18], [16, 26], [6, 18], [-6, 30], [-14, 18]])), INK.aceite),
  ].join("");
}
