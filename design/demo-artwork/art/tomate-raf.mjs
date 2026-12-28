// Tomate Raf, the winter tomato from Almería: squat and deeply ribbed, dark green on the
// shoulders with the red coming up from underneath. The half shows its thick walls and the
// green jelly it keeps round the seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, smooth } from "../lib/shapes.mjs";
import { calyx, pip, plated, stalk } from "../lib/veg.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [whole(r, 556, 212, 212, 164), half(r, 670, 466, 140)].join("");
  },
};

export default art;

// side on: a dip at the stalk and a sharp notch at the foot of every rib
const BODY = [
  [-0.03, -0.74, 1], [0.18, -0.99], [0.44, -0.97], [0.58, -0.78, 1], [0.84, -0.8], [1.02, -0.56], [0.9, -0.32, 1], [1.07, -0.08],
  [1.04, 0.32], [0.82, 0.5, 1], [0.84, 0.76], [0.62, 0.94], [0.38, 0.82, 1], [0.18, 1.01], [-0.14, 1.02], [-0.3, 0.84, 1],
  [-0.52, 0.98], [-0.8, 0.84], [-0.82, 0.54, 1], [-1.03, 0.42], [-1.08, 0.06], [-0.91, -0.18, 1], [-1.02, -0.46],
  [-0.88, -0.76], [-0.6, -0.78, 1], [-0.44, -0.99], [-0.2, -1.01],
];
// from the stalk to each notch, bowed the way the rib bulges
const GROOVES = [
  [[0.06, -0.66], [0.36, -0.8], [0.58, -0.78]],
  [[0.1, -0.62], [0.58, -0.6], [0.9, -0.32]],
  [[0.08, -0.6], [0.52, -0.2], [0.68, 0.18], [0.82, 0.5]],
  [[0.02, -0.58], [0.22, -0.06], [0.32, 0.4], [0.38, 0.82]],
  [[-0.06, -0.58], [-0.24, -0.04], [-0.32, 0.42], [-0.3, 0.84]],
  [[-0.1, -0.6], [-0.52, -0.22], [-0.74, 0.18], [-0.82, 0.54]],
  [[-0.12, -0.64], [-0.54, -0.54], [-0.91, -0.18]],
  [[-0.08, -0.68], [-0.34, -0.84], [-0.6, -0.78]],
];

function whole(r, cx, cy, rx, ry) {
  const P = (pts) => pts.map(([x, y, c]) => [cx + x * rx, cy + y * ry, c]);
  const body = smooth(P(BODY));
  const box = [cx - rx * 1.1, cy - ry * 1.1, cx + rx * 1.1, cy + ry * 1.1];
  const top = [cx - rx * 0.02, cy - ry * 0.64];
  // the green cap, its edge waving: further down on the crest of each rib
  const CAP = [
    [-1.3, -1.3], [1.3, -1.3], [1.3, -0.14], [0.94, -0.06], [0.74, 0.1], [0.56, -0.04], [0.34, 0.06], [0.12, 0.2], [-0.1, 0.06],
    [-0.3, 0.04], [-0.52, 0.18], [-0.74, 0], [-0.92, 0.02], [-1.3, -0.1],
  ];
  // the ripening runs on ahead of it in fine streaks
  const tongues = [[[0.74, 0], [0.76, 0.2], [0.72, 0.42]], [[0.14, 0.12], [0.2, 0.36], [0.19, 0.6]], [[-0.52, 0.1], [-0.55, 0.3], [-0.53, 0.46]], [[0.96, -0.1], [0.97, 0.08], [0.93, 0.2]], [[-0.13, 0.04], [-0.14, 0.26], [-0.16, 0.42]]];
  return [
    ink(smooth(P(BODY.map(([x, y, c]) => [x + 0.05, y + 0.1, c]))), INK.key, 'opacity="0.3"'),
    plated(
      "raf",
      body,
      INK.granate,
      ink(smooth(P(BODY.map(([x, y, c]) => [x * 0.93 - 0.07, y * 0.93 - 0.06, c]))), INK.rojo) +
        ink(smooth(P(CAP.map(([x, y]) => [x, y > -1 ? y + 0.12 : y]))), INK.aceite) +
        ink(tongues.map((t) => brush(P(t), [30, 3], 20)).join(""), INK.aceite) +
        ink(smooth(P(CAP)), INK.verde) +
        ink(tongues.slice(0, 3).map((t) => brush(P(t.map(([x, y]) => [x, y - 0.06])), [17, 2], 20)).join(""), INK.verde) +
        // the darkest green sits round the shoulders
        ink(smooth(P([[-1.3, -1.3], [1.3, -1.3], [1.3, -0.5], [0.66, -0.42], [0.4, -0.22], [0.14, -0.36], [-0.24, -0.2], [-0.48, -0.42], [-0.8, -0.3], [-1.3, -0.4]])), INK.bosque) +
        // the lit side of the crown
        ink(smooth(P([[-0.82, -0.7], [-0.5, -0.86], [-0.26, -0.8], [-0.34, -0.62], [-0.66, -0.46], [-0.88, -0.36]])), INK.hoja) +
        ink(smooth(P([[0.2, -0.86], [0.42, -0.88], [0.5, -0.72], [0.28, -0.66]])), INK.hoja) +
        // ribs: dark green over the shoulders, running to crimson below
        ink(GROOVES.map((g) => brush(P(g), (t) => 5 + 13 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.2)), 30)).join(""), INK.umbria) +
        inside("raf-foot", smooth(P([[-1.3, 0.06], [1.3, 0.06], [1.3, 1.3], [-1.3, 1.3]])), ink(GROOVES.map((g) => brush(P(g), (t) => 5 + 13 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.2)), 30)).join(""), INK.granate)) +
        ink([[[0.14, -0.7], [0.44, -0.58], [0.66, -0.4]], [[-0.2, -0.66], [-0.46, -0.46], [-0.64, -0.14]], [[-0.04, -0.5], [-0.04, -0.2], [-0.08, 0.04]], [[0.2, -0.44], [0.4, -0.22], [0.5, 0.04]]].map((g) => brush(P(g), [9, 2], 20)).join(""), INK.lima, 'opacity="0.75"') +
        ink(dots(r, 46, box, [2, 3.6], (x, y) => Math.max(0, 1 - Math.abs((y - cy) / ry - 0.2) / 0.22)), INK.lima, 'opacity="0.6"'),
    ),
    calyx(r, top, { count: 5, length: 70, width: 14, rot: -80, squash: 0.5, fill: INK.olivo, rib: INK.lima }),
    stalk([top, [top[0] + 4, top[1] - 26], [top[0] + 22, top[1] - 40]], [16, 11], INK.olivo, INK.lima),
  ].join("");
}

/** Cut across: a lobed outline, red-pink walls, green jelly and pale seeds. */
function half(r, cx, cy, R) {
  const lobed = (f, dx = 0, dy = 0, k = 0.07) => {
    const pts = [];
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + 0.2;
      const rad = R * f * (1 + k * Math.cos(6 * a) + 0.02 * Math.sin(3 * a));
      pts.push([cx + dx + Math.cos(a) * rad, cy + dy + Math.sin(a) * rad * 0.9]);
    }
    return smooth(pts);
  };
  const at = (a, f) => [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f * 0.9];
  let holes = "";
  let gel = "";
  let seeds = "";
  for (let i = 0; i < 6; i++) {
    const a = 0.2 + (i / 6) * Math.PI * 2 + (r() - 0.5) * 0.25;
    const w = 0.34 + r() * 0.1;
    holes += smooth([at(a, 0.24), at(a - w * 0.8, 0.5), at(a - w * 0.62, 0.74), at(a, 0.8), at(a + w * 0.62, 0.74), at(a + w * 0.8, 0.5)]);
    gel += smooth([at(a, 0.34), at(a - w * 0.55, 0.52), at(a - w * 0.4, 0.68), at(a, 0.72), at(a + w * 0.4, 0.68), at(a + w * 0.55, 0.52)]);
    for (let k = 0; k < 4; k++) {
      const [x, y] = at(a + (k - 1.5) * w * 0.34, 0.52 + (k % 2) * 0.12);
      seeds += pip(x, y, 7.5, 5.5, (a * 180) / Math.PI + (k - 1.5) * 30);
    }
  }
  return [
    ink(lobed(1, 12, 22), INK.granate),
    ink(lobed(1), INK.verde),
    inside("raf-cut", lobed(1), ink(dots(r, 140, [cx - R, cy - R * 0.1, cx + R, cy + R], [2.6, 5]), INK.ladrillo)),
    ink(lobed(0.9), INK.coral),
    ink(holes, INK.ladrillo),
    ink(gel, INK.pera),
    ink(seeds, INK.cream),
    ink(lobed(0.2, 0, 0, 0.14), INK.rosa),
  ].join("");
}
