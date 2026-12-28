// Puerro: long white shafts with their beards of root, opening into flat
// blue-green leaves.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.indigo,
  draw(r) {
    return [
      leek(r, 0, [800, 470], [606, 120]),
      leek(r, 1, [724, 520], [500, 148]),
      leek(r, 2, [630, 548], [414, 214]),
      // the string round all three
      ink(brush([[560, 368], [640, 378], [724, 340]], () => 15) + brush([[566, 390], [646, 400], [730, 362]], () => 10), INK.ocre),
    ].join("");
  },
};

export default art;

function leek(r, i, [x0, y0], [x1, y1]) {
  const [dx, dy] = [x1 - x0, y1 - y0];
  const len = Math.hypot(dx, dy);
  const [ux, uy] = [dx / len, dy / len];
  const at = (d, off) => [x0 + ux * d - uy * off, y0 + uy * d + ux * off];
  const width = 92;

  let roots = "";
  for (let k = 0; k < 24; k++) {
    const u = k / 23 - 0.5;
    roots += brush([at(4, u * 70), at(-30 - r() * 14, u * 108 + (r() - 0.5) * 20), at(-52 - r() * 30, u * 140 + (r() - 0.5) * 34)], [6, 1], 10);
  }
  const blade = (off, reach, spread, fill, rib) => {
    const line = [at(len * 0.7, off), at(len + reach * 0.42, off + spread * 0.5), at(len + reach, off + spread * 1.5)];
    return ink(brush(line, (t) => 62 * (1 - Math.pow(t, 1.6)) + 2, 40), fill) + ink(brush(line, (t) => 7 * (1 - t), 30), rib);
  };
  const shaft = brush([at(0, 0), at(len * 0.5, 0), at(len * 0.82, 0)], (t) => width * (0.92 - t * 0.1), 40);
  return [
    ink(roots, INK.cream),
    blade(-18, 170, -82, INK.bosque, INK.olivo),
    blade(20, 186, 84, INK.verde, INK.salvia),
    blade(0, 230, 10, INK.verde, INK.salvia),
    ink(brush([at(0, 14), at(len * 0.82, 14)], () => width - 8, 10), INK.key, 'opacity="0.35"'),
    ink(shaft, INK.paper),
    inside(
      `leek${i}`,
      shaft,
      ink(brush([at(len * 0.46, 0), at(len * 0.66, 0), at(len * 0.86, 0)], () => width, 20), INK.brote) +
        ink(brush([at(len * 0.66, 0), at(len * 0.86, 0)], () => width, 10), INK.lima) +
        ink(brush([at(0, width * 0.3), at(len * 0.8, width * 0.28)], () => width * 0.24, 20), INK.salvia, 'opacity="0.75"') +
        ink([-0.14, 0.08].map((f) => brush([at(16, width * f), at(len * 0.74, width * f)], () => 4.6, 20)).join(""), INK.salvia),
    ),
    ink(smooth([at(len * 0.78, -width * 0.42), [...at(len * 0.98, -6), 1], at(len * 0.84, 4), [...at(len * 0.94, width * 0.3), 1], at(len * 0.76, width * 0.42)]), INK.olivo),
    ink(brush([at(2, -width * 0.42), at(-6, 0), at(2, width * 0.42)], () => 17, 20), INK.canela),
  ].join("");
}
