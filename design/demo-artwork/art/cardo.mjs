// Cardo: a few very broad, curved, pale stalks, ribbed and hollow backed, with a
// ragged grey-green leaf left along the edge, tied and cut square. A winter
// vegetable of Aragón.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, poly, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.petroleo,
  draw(r) {
    return [
      stalk(r, [[606, 566], [520, 420], [396, 300], [352, 140]], 112, -1, 0),
      stalk(r, [[746, 566], [760, 420], [744, 250], [830, 96]], 112, 1, 1),
      stalk(r, [[648, 574], [576, 410], [500, 232], [508, -14]], 138, -1, 2),
      stalk(r, [[706, 576], [690, 420], [640, 230], [690, -30]], 146, 1, 3),
      twine(),
    ].join("");
  },
};

export default art;

function stalk(r, line, width, side, i) {
  const w = (t) => width * (1 - t * 0.46);
  // scraps of jagged leaf, on one edge only, unevenly spaced
  const points = spine(line, 60);
  let fringe = "";
  for (let k = 20; k < 58; k += 5 + Math.floor(r() * 4)) {
    const p = points[k];
    const edge = [p.x - p.ty * (w(p.t) / 2 - 10) * side, p.y + p.tx * (w(p.t) / 2 - 10) * side];
    const out = [-p.ty * side, p.tx * side];
    const len = 34 + r() * 30;
    const at = (a, b) => [edge[0] + out[0] * a + p.tx * b, edge[1] + out[1] * a + p.ty * b];
    fringe += poly([at(0, -20), at(len * 0.55, -6), at(len * 0.5, 12), at(len, 26), at(len * 0.45, 28), at(len * 0.62, 50), at(0, 34)]);
  }
  const shape = brush(line, w, 60);
  const shift = (f) => line.map(([x, y]) => [x + width * f * side, y]);
  const [ex, ey] = line[0];
  return [
    ink(fringe, i % 2 ? INK.olivo : INK.salvia),
    ink(brush(line.map(([x, y]) => [x + 12, y + 14]), w, 60), INK.key, 'opacity="0.35"'),
    ink(shape, INK.salvia),
    inside(
      `cardo${i}`,
      shape,
      // the hollow of the channel, between two raised edges
      ink(brush(shift(0.1), (t) => w(t) * 0.46, 50), INK.brote) +
        ink(brush(shift(0.4), (t) => w(t) * 0.24, 50), INK.olivo) +
        ink([-0.06, 0.12].map((f) => brush(shift(f), (t) => w(t) * 0.06, 50)).join(""), INK.olivo) +
        ink(brush(shift(-0.3), (t) => w(t) * 0.16, 50), INK.paper),
    ),
    // the cut end, a thick crescent
    ink(smooth([[ex - width * 0.5, ey - 6, 1], [ex - width * 0.18, ey - 24], [ex + width * 0.18, ey - 24], [ex + width * 0.5, ey - 6, 1], [ex + width * 0.3, ey + 30], [ex, ey + 40], [ex - width * 0.3, ey + 30]]), INK.cream),
    ink(smooth([[ex - width * 0.28, ey + 4], [ex, ey - 8], [ex + width * 0.28, ey + 4], [ex, ey + 20]]), INK.lima),
  ].join("");
}

function twine() {
  return ink(brush([[532, 448], [622, 472], [716, 470], [802, 440]], () => 20) + brush([[540, 478], [628, 502], [712, 500], [796, 470]], () => 13), INK.ocre) + ink(brush([[702, 488], [746, 528], [740, 578]], [10, 7]) + brush([[708, 486], [766, 510], [792, 550]], [10, 7]), INK.ocre);
}
