// Tomate Daniela: the firm, round, slightly flattened salad tomato, with its long
// curling calyx, and a half showing the chambers of seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";

const BODY = [
  [-6, -168], [68, -190], [148, -166], [200, -96], [214, -4], [196, 90], [142, 156], [62, 188],
  [-28, 190], [-116, 168], [-182, 108], [-212, 16], [-204, -84], [-154, -160], [-76, -190],
];

const art = {
  ground: INK.bosque,
  draw(r) {
    const [cx, cy] = [506, 232];
    const body = smooth(BODY.map(([x, y]) => [cx + x, cy + y]));
    const lit = smooth(BODY.map(([x, y]) => [cx + x * 0.94 - 26, cy + y * 0.94 - 22]));
    const top = [498, 66];

    // five faint shoulders running down from the stalk
    const creases = [
      [top, [420, 92], [356, 160]],
      [top, [580, 90], [650, 150]],
      [top, [466, 130], [430, 218]],
      [top, [540, 126], [580, 202]],
    ]
      .map((p) => brush(p, (t) => 13 * (1 - t), 20))
      .join("");

    return [
      ink(body, INK.granate),
      inside(
        "tomato",
        body,
        ink(lit, INK.rojo) +
          ink(dots(r, 260, [360, 90, 720, 440], [1.8, 3.6], (x, y) => Math.max(0, (x - 520) / 240 + (y - 240) / 260 - 0.1)), INK.granate) +
          ink(glint(r, 506, 232, 212, 188, { from: 176, to: 252, at: 0.76 }), INK.rosa) +
          ink(creases, INK.granate, 'opacity="0.75"'),
      ),
      calyx(top),
      cutHalf(r, 650, 458, 158),
    ].join("");
  },
};

export default art;

function calyx([x, y]) {
  const sepals = [
    [[x, y], [x - 58, y - 4], [x - 108, y + 20], [x - 134, y + 4]],
    [[x, y], [x - 40, y + 34], [x - 56, y + 74], [x - 84, y + 88]],
    [[x, y], [x + 18, y + 46], [x + 8, y + 86], [x + 24, y + 112]],
    [[x, y], [x + 56, y + 16], [x + 94, y + 48], [x + 132, y + 44]],
    [[x, y], [x + 54, y - 26], [x + 102, y - 22], [x + 126, y - 46]],
    [[x, y], [x - 24, y - 38], [x - 62, y - 48], [x - 74, y - 78]],
  ];
  const width = (t) => 36 * Math.pow(Math.max(0, Math.sin(Math.PI * (0.2 + t * 0.8))), 1.1) + 2;
  return [
    ink(sepals.map((s) => brush(s, width)).join(""), INK.verde),
    ink(sepals.map((s) => brush(s, [5, 1])).join(""), INK.lima),
    ink(brush([[x, y + 6], [x + 4, y - 30], [x + 26, y - 56]], [27, 20]), INK.hoja),
    ink(smooth(oval(x + 28, y - 58, 15, 11, { count: 7, rot: -35 })), INK.cuero),
  ].join("");
}

function cutHalf(r, cx, cy, R) {
  const squash = 0.92;
  const ring = (f, dx = 0, dy = 0, jitter = 0.012) => smooth(oval(cx + dx, cy + dy, R * f, R * f * squash, { count: 11, jitter, r }));
  const at = (a, f) => [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f * squash];

  let chambers = "";
  let gel = "";
  let seeds = "";
  // four chambers, none quite like its neighbour
  for (const [mid, half] of [[-2.42, 0.66], [-0.86, 0.5], [0.62, 0.68], [2.26, 0.52]]) {
    chambers += smooth([at(mid, 0.2), at(mid - half * 0.85, 0.46), at(mid - half, 0.68), at(mid - half * 0.4, 0.8), at(mid + half * 0.4, 0.8), at(mid + half, 0.68), at(mid + half * 0.85, 0.46)]);
    gel += smooth([at(mid, 0.28), at(mid - half * 0.55, 0.48), at(mid - half * 0.4, 0.66), at(mid, 0.7), at(mid + half * 0.4, 0.66), at(mid + half * 0.55, 0.48)]);
    for (let k = 0; k < 7; k++) {
      const a = mid + (k / 6 - 0.5) * 1.0;
      const [sx, sy] = at(a, 0.45 + (k % 2) * 0.11 + r() * 0.05);
      seeds += smooth(oval(sx, sy, 9, 6.5, { count: 6, rot: (a * 180) / Math.PI, r }));
    }
  }

  return [
    ink(ring(1.0, 14, 24), INK.granate),
    ink(ring(1.0), INK.rojo),
    ink(ring(0.89), INK.coral),
    ink(chambers, INK.granate),
    ink(gel, INK.teja),
    ink(seeds, INK.cream),
    ink(smooth(oval(cx, cy, R * 0.13, R * 0.12, { count: 8, jitter: 0.22, r })), INK.rosa),
  ].join("");
}
