// Uva Negra: round blue-black grapes under a pale bloom, heaped in an earthenware
// bowl with an autumn vine leaf. The white grape hangs; this one is served.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { disc, pip, stroke } from "../fruit-kit.mjs";

// back of the heap first
const HEAP = [
  [604, 138], [676, 128], [556, 186], [634, 180], [712, 178], [520, 240], [596, 234], [672, 228], [748, 236], [492, 300],
  [568, 292], [642, 286], [716, 292], [786, 304], [532, 350], [608, 344], [684, 346], [756, 358], [486, 366], [640, 388], [566, 392], [718, 390],
];

const art = {
  ground: INK.cielo,
  draw(r) {
    return [
      `<g transform="translate(-30 0)">`,
      leaf(r, [486, 148], -34, 0.9),
      stroke([[700, -20], [668, 60], [640, 128], [628, 210]], [24, 11], INK.nogal),
      stroke([[668, 58], [724, 52], [764, 80], [760, 112], [738, 108]], [9, 5], INK.oliva),
      // the far lip of the bowl
      ink(smooth(oval(648, 420, 206, 48, { count: 14, jitter: 0.008, r })), INK.ladrillo),
      ink(smooth(oval(648, 424, 184, 36, { count: 14, jitter: 0.008, r })), INK.nogal),
      HEAP.map((g, i) => grape(r, `h${i}`, g, i % 3 === 1)).join(""),
      bowl(r),
      grape(r, "spill-a", [522, 428]),
      cutGrape(r, 756, 524),
      "</g>",
    ].join("");
  },
};

export default art;

function grape(r, id, [x, y], ripe = false) {
  const body = disc(r, x, y, 45, 47, { jitter: 0.02 });
  // two flat plates and a freckle of bloom: a single bright glint would read as a glass bead
  return [
    ink(body, INK.key),
    inside(
      `negra-${id}`,
      body,
      ink(disc(r, x - 9, y - 9, 41, 43, { jitter: 0.02 }), ripe ? INK.ciruela : INK.indigo) +
        ink(disc(r, x - 15, y - 17, 19, 22, { jitter: 0.24 }), INK.violeta, 'opacity="0.7"') +
        ink(dots(r, 5 + Math.floor(r() * 8), [x - 36, y - 38, x + 6, y + 4], [1.6, 3], (px, py) => Math.max(0, 1 - Math.hypot(px - x + 16, py - y + 18) / 24)), INK.lila),
    ),
  ].join("");
}

function bowl(r) {
  const body = [[442, 420], [492, 446], [580, 464], [648, 468], [716, 464], [804, 446], [854, 420], [830, 494], [778, 556], [710, 590], [586, 590], [518, 556], [466, 494]];
  const d = smooth(body);
  return [
    ink(d, INK.ladrillo),
    inside("negra-bowl", d, ink(smooth(body.map(([x, y]) => [x * 0.95 + 16, y * 0.97 + 2])), INK.teja) + ink(dots(r, 90, [450, 440, 850, 590], [1.8, 3.4]), INK.ladrillo)),
    // a painted band, as on Aragonese earthenware
    ink(brush([[470, 494], [560, 524], [648, 530], [736, 524], [826, 494]], [13, 13]), INK.cream),
    ink([...Array(9)].map((_, i) => disc(r, 506 + i * 36, 548 + Math.sin((i / 8) * Math.PI) * 12, 8.5)).join(""), INK.cream),
    ink(brush([[442, 420], [492, 446], [580, 464], [648, 468], [716, 464], [804, 446], [854, 420]], [18, 18], 64), INK.arcilla),
  ].join("");
}

/** One split berry: pale green flesh and its two seeds. */
function cutGrape(r, cx, cy) {
  return [
    ink(disc(r, cx + 7, cy + 11, 52, 49), INK.cuero),
    ink(disc(r, cx, cy, 52, 49), INK.key),
    ink(disc(r, cx, cy, 43, 40), INK.lima),
    ink(disc(r, cx, cy, 33, 31), INK.brote),
    ink(pip(cx - 12, cy - 2, 27, 14, -22) + pip(cx + 13, cy + 2, 27, 14, 24), INK.nogal),
  ].join("");
}

/** A vine leaf turned red, five lobes and a vein into each. */
function leaf(r, at, rot, scale) {
  const P = (pts) => place(pts, at, rot, scale);
  const outline = [
    [0, -132, 1], [22, -104], [40, -100, 1], [40, -66], [74, -82, 1], [88, -94], [122, -100, 1], [104, -62], [118, -46, 1], [86, -30],
    [82, -10], [114, -2], [148, 26, 1], [112, 32], [118, 56, 1], [80, 56], [70, 80, 1], [42, 64], [12, 46], [0, 70],
    [-12, 46], [-42, 64], [-70, 80, 1], [-80, 56], [-118, 56, 1], [-112, 32], [-148, 26, 1], [-114, -2], [-82, -10], [-86, -30],
    [-118, -46, 1], [-104, -62], [-122, -100, 1], [-88, -94], [-74, -82, 1], [-40, -66], [-40, -100, 1], [-22, -104],
  ];
  const veins = [[[0, 68], [2, -36], [0, -120]], [[0, 56], [48, -26], [108, -88]], [[0, 56], [-48, -26], [-108, -88]], [[0, 60], [64, 36], [132, 26]], [[0, 60], [-64, 36], [-132, 26]]];
  const d = smooth(P(outline));
  return [
    ink(d, INK.granate),
    ink(smooth(P(outline.map(([x, y, c]) => [x * 0.9 - 7, y * 0.9 - 6, c]))), INK.rojo),
    inside("negra-leaf", d, ink(smooth(P(oval(-34, -30, 62, 56, { count: 11, jitter: 0.3, r }))), INK.teja)),
    ink(veins.map((v) => brush(P(v), [9 * scale, 2])).join(""), INK.oro),
    stroke(P([[0, 66], [24, 100], [70, 112]]), [11, 8], INK.nogal),
  ].join("");
}
