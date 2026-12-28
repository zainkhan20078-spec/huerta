// Guindilla: a bunch of very thin, curled hot chillies tied by their long stalks, mostly red
// with a couple still green. Thinness is the whole point of it.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, spine } from "../lib/shapes.mjs";

const RED = [INK.carmin, INK.rojo, INK.coral];
const GREEN = [INK.verde, INK.hoja, INK.lima];

const TIE = [690, 92];

const art = {
  ground: INK.ciruela,
  draw() {
    // [neck, two points of the curl, tip, colours], back ones first
    const bunch = [
      [[640, 130], [560, 118], [486, 150], [444, 100], GREEN],
      [[734, 140], [792, 214], [812, 318], [770, 392], RED],
      [[668, 158], [646, 270], [676, 388], [746, 466], RED],
      [[624, 152], [540, 184], [494, 248], [402, 244], RED],
      [[712, 150], [736, 280], [706, 420], [634, 510], GREEN],
      [[644, 164], [590, 262], [590, 366], [532, 448], RED],
      [[618, 170], [540, 244], [486, 340], [412, 362], RED],
      [[690, 170], [686, 300], [734, 440], [820, 512], RED],
    ];
    return [
      ...bunch.map(([neck, b, c, tip, inks], i) => chilli(i, [neck, b, c, tip], inks)),
      // the long stalks, gathered and tied
      ...bunch.map(([neck], i) => ink(brush([neck, [(neck[0] + TIE[0]) / 2 + (i - 4) * 3, (neck[1] + TIE[1]) / 2 - 14], TIE, [724 + i * 9, 40 - i * 5], [746 + i * 17, -30]], [13, 9], 40), i % 2 ? INK.olivo : INK.oliva)),
      // a few turns of twine round the stalks
      ink([[0, 0], [2, 16], [4, 32]].map(([dx, dy]) => brush([[658 + dx, 78 + dy], [694 + dx, 94 + dy], [732 + dx, 88 + dy]], [13, 12])).join(""), INK.canela),
      ink([[0, 0], [2, 16], [4, 32]].map(([dx, dy]) => brush([[662 + dx, 76 + dy], [694 + dx, 90 + dy], [726 + dx, 85 + dy]], [5, 4])).join(""), INK.paja),
    ].join("");
  },
};

export default art;

function chilli(i, line, [shade, skin, light]) {
  const w = (t) => 50 * Math.min(1, 0.55 + t * 4) * Math.pow(Math.max(0, 1 - Math.pow(t, 2) * 0.86), 0.9) * (1 + 0.06 * Math.sin(t * 19 + i));
  const body = brush(line, w, 56);
  const shifted = (k) => line.map(([x, y]) => [x - 50 * k * 0.7, y - 50 * k]);
  const [a, b] = spine(line, 30);
  const [ux, uy] = [a.x - b.x, a.y - b.y];
  const m = Math.hypot(ux, uy);
  const out = (d, side = 0) => [a.x + (ux / m) * d - (uy / m) * side, a.y + (uy / m) * d + (ux / m) * side];
  return [
    ink(body, shade),
    inside(
      `guindilla-${i}`,
      body,
      ink(brush(shifted(0.16), (t) => w(t) * 0.8, 56), skin) +
        ink(brush(shifted(0.24).slice(0, 3), (t) => 13 * Math.sin(Math.PI * t), 30), light) +
        ink(brush(shifted(0.26).slice(1, 4), (t) => 6 * Math.sin(Math.PI * t), 30), INK.paja, 'opacity="0.8"'),
    ),
    ink(brush([out(-4, -22), out(14), out(-4, 22)], [13, 13]), INK.olivo),
  ].join("");
}
