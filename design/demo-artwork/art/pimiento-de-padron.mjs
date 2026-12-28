// Pimiento de Padrón: small, stubby, furrowed peppers with long curly stalks, heaped by the
// handful in a clay cazuela. Now and then one has already turned red (and, they say, hot).
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";
import { lifted, plated, stalk } from "../lib/veg.mjs";

// stalk end up
const PADRON = [
  [-4, -66], [22, -62], [42, -46], [38, -16], [34, 8], [22, 40], [12, 70], [-2, 80, 1], [-16, 62], [-24, 34],
  [-42, 6], [-44, -30], [-32, -58],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    // kept light: the heap has to stand off the dark ground even when the tile turns grey
    const green = [INK.verde, INK.hoja, INK.lima];
    const dark = [INK.verde, INK.hoja, INK.oliva];
    const pale = [INK.hoja, INK.lima, INK.brote];
    const red = [INK.granate, INK.rojo, INK.coral];
    // [x, y, turn, size, colours], back of the heap first
    const heap = [
      [514, 236, -48, 1.16, dark], [626, 186, 8, 1.2, pale], [732, 236, 40, 1.18, dark], [456, 320, -84, 1.12, green],
      [566, 280, 30, 1.26, green], [684, 292, -30, 1.24, pale], [792, 320, 74, 1.12, green], [518, 366, 112, 1.16, dark],
      [630, 356, -138, 1.04, red], [730, 372, 130, 1.18, green],
    ];
    const bowl = smooth([[352, 396, 1], [470, 432], [608, 446], [748, 432], [866, 396, 1], [838, 500], [762, 566], [608, 590], [456, 566], [380, 500]]);
    const mouth = smooth([[352, 396, 1], [420, 326], [608, 296], [798, 326], [866, 396, 1], [748, 432], [608, 446], [470, 432]]);
    const dish = [
      // inside of the dish
      ink(mouth, INK.siena),
      ...heap.map(([x, y, turn, size, inks], i) => pepper(r, i, [x, y], turn, size, inks)),
      ink(bowl, INK.ladrillo),
      inside(
        "cazuela",
        bowl,
        ink(smooth([[340, 380, 1], [470, 420], [608, 434], [700, 426], [690, 520], [560, 560], [440, 540], [376, 470]]), INK.teja) +
          ink(dots(r, 110, [360, 420, 860, 590], [1.8, 3.6], (x, y) => Math.max(0, (x - 600) / 260 + (y - 480) / 200 + 0.1)), INK.siena),
      ),
      // the glazed lip
      ink(brush([[354, 398], [470, 434], [608, 448], [748, 434], [864, 398]], () => 22, 60), INK.cuero),
      ink(brush([[364, 396], [470, 428], [608, 441], [700, 436]], [8, 3], 40), INK.arcilla),
      pepper(r, "over", [806, 470], -50, 1.04, pale),
    ].join("");
    // set a little up and to the right, clear of the price card
    return `<g transform="translate(24 -26)">${dish}</g>`;
  },
};

export default art;

function pepper(r, id, at, turn, size, [shade, skin, light]) {
  const P = (pts) => place(pts, at, turn, size);
  const body = smooth(P(PADRON));
  const furrow = (pts) => brush(P(pts), (t) => 9 * size * Math.sin(Math.PI * t) + 1, 20);
  return [
    plated(
      `padron-${id}`,
      body,
      shade,
      ink(smooth(P(lifted(PADRON, 0.82, 0.9, -8, -5))), skin) +
        ink(furrow([[6, -52], [2, -8], [-4, 44]]) + furrow([[28, -40], [20, -6], [6, 40]]), shade) +
        ink(brush(P([[-24, -40], [-27, -16], [-19, 12]]), (t) => 6.5 * size * Math.sin(Math.PI * t) + 1, 16), light),
    ),
    ink(brush(P([[-26, -58], [-2, -68], [24, -60]]), [13 * size, 13 * size]), INK.olivo),
    stalk([P([[-2, -64]])[0], P([[0, -94]])[0], P([[16, -112]])[0], P([[38, -114]])[0]], [15 * size, 8 * size], INK.olivo, INK.lima),
  ].join("");
}
