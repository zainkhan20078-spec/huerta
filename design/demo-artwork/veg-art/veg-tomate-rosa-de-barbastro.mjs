// Tomate Rosa de Barbastro, from the Somontano: very big, squat and uneven, rose-pink rather than
// red, gathered into ribs at the shoulders where a little green lingers. A thick slice shows what
// it is bought for: almost all flesh, with many small pockets and few seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { calyx, mixed, pip, stalk } from "../veg-lib.mjs";

const BODY = [
  [506, 62], [566, 24], [650, 34], [690, 66, 1], [746, 70], [778, 130], [784, 210], [752, 292], [700, 330], [650, 338, 1],
  [596, 390], [504, 398], [444, 368, 1], [378, 372], [316, 324], [288, 240], [300, 166], [340, 118, 1], [368, 70], [432, 48], [474, 66, 1],
];

const art = {
  ground: INK.salvia,
  draw(r) {
    const body = smooth(BODY);
    const lit = smooth(BODY.map(([x, y, c]) => [536 + (x - 536) * 0.95 - 16, 214 + (y - 214) * 0.93 - 14, c]));
    const scar = [528, 98];
    // the ribs run out from the stalk to the dents in the outline
    const ribs = [
      [[505, 96], [420, 90], [342, 118]],
      [[512, 118], [446, 214], [442, 366]],
      [[540, 122], [612, 214], [648, 336]],
      [[550, 100], [640, 82], [690, 68]],
      [[526, 84], [504, 66], [476, 66]],
      [[552, 110], [660, 150], [736, 244]],
    ];
    return [
      mixed(body, INK.carmin, INK.violeta, 0.12),
      inside(
        "barbastro",
        body,
        mixed(lit, INK.rojo, INK.lila, 0.46) +
          // each rib is a fold, shaded on one wall and catching light on the other
          ink(ribs.map((v) => brush(v, (t) => 24 * (1 - t) * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.2)) + 4, 30)).join(""), INK.carmin, 'opacity="0.9"') +
          ink(ribs.map((v) => brush(v.map(([x, y]) => [x + 20, y + 12]), (t) => 11 * Math.sin(Math.PI * t), 30)).join(""), INK.rosa, 'opacity="0.8"') +
          // green shoulders: fine streaks fanning out from the stalk
          ink(shoulders(r, scar), INK.oliva, 'opacity="0.75"') +
          ink(dots(r, 70, [420, 56, 650, 160], [2, 3.6], (x, y) => Math.max(0, 1 - Math.hypot((x - 532) / 1.8, y - 100) / 66)), INK.pera) +
          ink(glint(r, 536, 214, 250, 190, { from: 170, to: 242, at: 0.76, count: 62 }), INK.paper, 'opacity="0.8"') +
          ink(dots(r, 130, [290, 60, 790, 400], [1.8, 3.4], (x, y) => Math.max(0, (x - 540) / 260 + (y - 220) / 250)), INK.carmin),
      ),
      // the corky scar round the stalk, with a short dry calyx
      ink(smooth(oval(scar[0], scar[1], 36, 20, { count: 11, jitter: 0.24, r })), INK.canela),
      calyx(r, scar, { count: 5, length: 82, width: 21, rot: -112, squash: 0.62, fill: INK.verde }),
      stalk([scar, [532, 64], [556, 36]], [27, 18]),
      slice(r, 650, 468, 172, 122),
    ].join("");
  },
};

export default art;

function shoulders(r, [x, y]) {
  let d = "";
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + (r() - 0.5) * 0.2;
    const reach = 54 + r() * 44;
    const at = (f, k) => [x + Math.cos(a) * f * 1.7, y + Math.sin(a) * f * 0.8 + k];
    d += brush([at(22, 0), at(reach * 0.6, 4), at(reach, 14)], [8.5, 1], 10);
  }
  return d;
}

/** A thick slice across the middle, lobed like the whole fruit. */
function slice(r, cx, cy, rx, ry) {
  const shape = (f, dx = 0, dy = 0) => {
    const pts = [];
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const rad = f * (1 + 0.055 * Math.cos(5 * a + 0.6) + 0.03 * Math.sin(2 * a));
      pts.push([cx + dx + Math.cos(a) * rx * rad, cy + dy + Math.sin(a) * ry * rad]);
    }
    return smooth(pts);
  };
  const at = (a, f) => [cx + Math.cos(a) * rx * f, cy + Math.sin(a) * ry * f];
  // [angle, distance out, size]: irregular little chambers, never a wheel
  const pockets = [[-2.7, 0.62, 1], [-1.95, 0.56, 0.8], [-1.15, 0.66, 1.05], [-0.3, 0.58, 0.85], [0.45, 0.66, 1], [1.3, 0.56, 0.9], [2.2, 0.66, 1.1], [3.0, 0.4, 0.6], [-1.4, 0.2, 0.55], [0.9, 0.24, 0.5]];
  let holes = "";
  let gel = "";
  let seeds = "";
  for (const [a, f, s] of pockets) {
    const [x, y] = at(a, f);
    const turn = (a * 180) / Math.PI + 90;
    holes += smooth(oval(x, y, 33 * s, 19 * s, { count: 8, rot: turn, jitter: 0.24, r }));
    gel += smooth(oval(x + 3, y + 3, 24 * s, 12 * s, { count: 7, rot: turn, jitter: 0.24, r }));
    for (let k = 0; k < 3; k++) seeds += pip(x + (k - 1) * 12 * s * Math.cos((turn * Math.PI) / 180), y + (k - 1) * 12 * s * Math.sin((turn * Math.PI) / 180), 5, 4, turn);
  }
  return [
    mixed(shape(1, 10, 22), INK.carmin, INK.vino, 0.55),
    mixed(shape(1), INK.carmin, INK.violeta, 0.12),
    mixed(shape(0.9), INK.rosa, INK.carmin, 0.34),
    mixed(holes, INK.carmin, INK.vino, 0.35),
    ink(gel, INK.coral),
    ink(seeds, INK.cream),
    ink(dots(r, 46, [cx - rx * 0.7, cy - ry * 0.7, cx + rx * 0.7, cy + ry * 0.7], [2, 3.6]), INK.paper, 'opacity="0.6"'),
  ].join("");
}
