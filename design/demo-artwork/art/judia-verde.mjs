// Judía verde: a loose handful of long, slim, straight beans of even thickness, each with its
// little stalk end and fine tail, matt green; one snapped in two shows the pale flesh and seeds.
// No stripes or gloss, which belong to the peppers, and no flat wide pods, which are perona.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth, spine } from "../lib/shapes.mjs";

const WIDTH_OF_BEAN = 35;

const art = {
  ground: INK.ciruela,
  draw(r) {
    // [stalk end, tail end, bow, tone]  lowest first; most run one way, two lie across them
    const beans = [
      [[380, 236], [724, 372], -12, 0],
      [[448, 84], [806, 352], 10, 1],
      [[790, 62], [520, 352], 8, 0],
      [[566, -6], [848, 280], -8, 0],
      [[402, 146], [752, 340], 8, 1],
      [[540, 46], [702, 408], -10, 0],
      [[478, 20], [820, 260], 12, 0],
      [[826, 128], [470, 260], -10, 1],
      [[412, 58], [754, 204], 12, 0],
      [[446, 40], [662, 366], 6, 1],
      [[622, 44], [786, 412], -8, 0],
    ];
    const tones = [[INK.hoja, INK.verde], [INK.olivo, INK.verde]];
    return [
      ...beans.map(([a, b, bow, tone], i) => bean(r, `bean${i}`, a, b, bow, tones[tone])),
      // the snapped one: two halves just parted, their broken ends showing the inside
      half(r, "snap-a", [[524, 528], [578, 488], [652, 478]]),
      half(r, "snap-b", [[838, 424], [784, 478], [716, 530]]),
    ].join("");
  },
};

export default art;

/** Even all along: full width almost to the ends, then a short draw to the tail. */
const thickness = (t) => WIDTH_OF_BEAN * (t < 0.05 ? 0.66 + t * 6.8 : t > 0.9 ? 0.25 + (1 - t) * 7.5 : 1);

function stalk([x, y], [dx, dy]) {
  const back = (d, s = 0) => [x - dx * d - dy * s, y - dy * d + dx * s];
  return ink(brush([back(-4), back(14, 3), back(24, 10)], [9, 6], 10), INK.olivo) + ink(brush([back(-8), back(4)], [20, 17], 4), INK.olivo);
}

function bean(r, id, a, b, bow, [fill, shade]) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const mid = [(a[0] + b[0]) / 2 - uy * bow + (r() - 0.5) * 6, (a[1] + b[1]) / 2 + ux * bow + (r() - 0.5) * 6];
  const line = [a, mid, b];
  const body = brush(line, thickness, 60);
  // the side turned away from the light: always the lower right of the two
  const down = ux - uy > 0 ? 1 : -1;
  const under = line.map(([x, y]) => [x - uy * 9 * down, y + ux * 9 * down]);
  const tail = brush([[b[0] - ux * 4, b[1] - uy * 4], [b[0] + ux * 18, b[1] + uy * 18], [b[0] + ux * 26 - uy * 12, b[1] + uy * 26 + ux * 12]], [7, 2], 12);
  return [
    ink(brush(line.map(([x, y]) => [x + 8, y + 13]), thickness, 60), INK.key, 'opacity="0.38"'),
    ink(body, fill),
    inside(id, body, ink(brush(under, () => 16, 40), shade)),
    ink(tail, fill),
    stalk(a, [ux, uy]),
  ].join("");
}

/** Half a bean, snapped: a long slanting break shows pale flesh and a row of tiny seeds. */
function half(r, id, line) {
  const w = WIDTH_OF_BEAN * 1.44;
  const points = spine(line, 30);
  const end = points[30];
  const body = brush(line, (t) => (t < 0.08 ? w * (0.66 + t * 4.25) : w), 40);
  const at = (along, across) => [end.x + end.tx * along - end.ty * across, end.y + end.ty * along + end.tx * across];
  // the break runs on the slant, ragged at its end
  const face = (f) => smooth([at(-48 * f, 0), at(-30 * f, -w * 0.32 * f), at(-2 * f, -w * 0.43 * f), [...at(9 * f, -w * 0.25 * f), 1], at(1 * f, -w * 0.11 * f), [...at(12 * f, w * 0.03 * f), 1], at(2 * f, w * 0.16 * f), [...at(10 * f, w * 0.3 * f), 1], at(-8 * f, w * 0.42 * f), at(-33 * f, w * 0.29 * f)]);
  const angle = (Math.atan2(end.ty, end.tx) * 180) / Math.PI;
  const seeds = [[-30, -2], [-17, 3], [-5, -2]].map(([d, across]) => smooth(oval(...at(d, across), 5, 4, { count: 7, rot: angle, r }))).join("");
  const down = end.tx - end.ty > 0 ? 1 : -1;
  return [
    ink(brush(line.map(([x, y]) => [x + 8, y + 14]), () => w, 40), INK.key, 'opacity="0.38"'),
    ink(body, INK.hoja),
    inside(id, body, ink(brush(line.map(([x, y]) => [x - end.ty * 13 * down, y + end.tx * 13 * down]), () => 22, 30), INK.verde)),
    stalk(line[0], [points[1].tx, points[1].ty]),
    ink(face(1.12), INK.salvia),
    ink(face(0.86), INK.brote),
    ink(seeds, INK.olivo),
  ].join("");
}
