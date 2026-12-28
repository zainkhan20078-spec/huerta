// Tomate Raf, the winter tomato from Almería: squat, glossy, gathered into ribs, dark green on the
// shoulders with pale streaks and only turning red underneath. The half shows its thick walls and
// the green jelly it keeps round the seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, smooth } from "../lib/shapes.mjs";
import { calyx, pip, plated, stalk } from "../veg-lib.mjs";

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [whole(r, 524, 216, 228, 188), half(r, 664, 456, 150)].join("");
  },
};

export default art;

function whole(r, cx, cy, rx, ry) {
  const P = (pts) => pts.map(([x, y, c]) => [cx + x * rx, cy + y * ry, c]);
  const BODY = [
    [-0.04, -0.8, 1], [0.24, -0.99], [0.56, -0.9], [0.66, -0.7, 1], [0.92, -0.58], [1.05, -0.12], [0.9, 0.3, 1], [0.95, 0.62],
    [0.68, 0.9], [0.34, 0.82, 1], [0.1, 1], [-0.28, 0.98], [-0.4, 0.8, 1], [-0.7, 0.86], [-0.96, 0.56], [-0.86, 0.24, 1],
    [-1.05, -0.14], [-0.9, -0.62], [-0.62, -0.72, 1], [-0.42, -0.94],
  ];
  const body = smooth(P(BODY));
  const top = [cx - rx * 0.02, cy - ry * 0.62];
  // short grooves over the shoulders, dying out on the way down
  const grooves = [
    [[-0.12, -0.66], [-0.54, -0.54], [-0.84, -0.04]],
    [[-0.1, -0.6], [-0.38, -0.2], [-0.42, 0.36]],
    [[0.02, -0.58], [0.2, -0.12], [0.26, 0.38]],
    [[0.08, -0.62], [0.52, -0.38], [0.8, 0.08]],
    [[0.04, -0.72], [0.34, -0.84], [0.62, -0.74]],
    [[-0.1, -0.72], [-0.36, -0.86], [-0.6, -0.76]],
  ].map(P);
  // the pale streaks that fan out from the stalk
  const streaks = [-158, -132, -100, -64, -30, -4, 28, 62, 98, 128, 150, 172].map((deg, i) => {
    const a = (deg * Math.PI) / 180;
    const reach = 0.5 + (i % 3) * 0.14;
    return [
      [top[0] + Math.cos(a) * 30, top[1] + Math.sin(a) * 20],
      [top[0] + Math.cos(a) * rx * reach * 0.6, top[1] + Math.sin(a) * ry * reach * 0.5 + 20],
      [top[0] + Math.cos(a) * rx * reach, top[1] + Math.sin(a) * ry * reach * 0.8 + 52],
    ];
  });
  const box = [cx - rx, cy - ry, cx + rx, cy + ry];
  // the lower edge of the green, in the same units as the body
  const cap = [[-1.2, -1.2], [1.2, -1.2], [1.2, -0.04], [0.82, 0], [0.7, 0.3], [0.56, 0.1], [0.24, 0.12], [0.14, 0.52], [-0.02, 0.56], [-0.12, 0.3], [-0.46, 0.14], [-0.6, 0.24], [-0.72, 0.42], [-0.86, 0.1], [-1.2, 0.08]];
  return [
    plated(
      "raf",
      body,
      INK.granate,
      ink(smooth(P(BODY.map(([x, y, c]) => [x * 0.95 - 0.06, y * 0.94 - 0.05, c]))), INK.rojo) +
        // the green cap comes further down on the crest of each rib; the red climbs the grooves,
        // and between the two runs the thin brownish edge of the ripening
        ink(smooth(P(cap.map(([x, y], i) => [x + (i % 3) * 0.02, y > -1 ? y + 0.05 + (i % 3) * 0.04 : y]))), INK.aceite) +
        ink(smooth(P(cap)), INK.verde) +
        ink(smooth(P([[-1.2, -1.2], [0.5, -1.2], [0.3, -0.5], [-0.3, -0.16], [-0.7, -0.04], [-1.2, -0.1]])), INK.hoja) +
        // freckles of green running on ahead into the red
        ink(dots(r, 80, box, [2.2, 4.6], (x, y) => Math.max(0, 1 - Math.abs((y - cy) / ry - 0.42 - Math.sin(x / 30) * 0.16) / 0.2)), INK.verde) +
        // the ribs carry on through the red underside
        ink(
          [[[-0.84, -0.04], [-0.9, 0.12], [-0.86, 0.3]], [[-0.42, 0.36], [-0.42, 0.6], [-0.4, 0.84]], [[0.26, 0.38], [0.32, 0.6], [0.34, 0.86]], [[0.8, 0.08], [0.9, 0.2], [0.92, 0.34]]]
            .map((g) => brush(P(g), (t) => 6 + 9 * t, 16))
            .join(""),
          INK.granate,
        ) +
        ink([[[-0.76, 0.4], [-0.74, 0.58], [-0.62, 0.7]], [[-0.26, 0.56], [-0.27, 0.74], [-0.18, 0.86]], [[0.46, 0.46], [0.46, 0.62], [0.54, 0.72]]].map((g) => brush(P(g), (t) => 15 * Math.sin(Math.PI * t) + 1.5, 14)).join(""), INK.coral) +
        ink(streaks.map((s) => brush(s, (t) => 9 * (1 - t) + 1.5, 16)).join(""), INK.lima, 'opacity="0.7"') +
        ink(grooves.map((g) => brush(g, (t) => 4 + 17 * Math.sin(Math.PI * Math.min(1, t * 0.85 + 0.15)), 30)).join(""), INK.bosque) +
        ink(grooves.slice(0, 4).map((g) => brush(g.map(([x, y]) => [x + 15, y + 8]), (t) => 7 * Math.sin(Math.PI * t), 30)).join(""), INK.lima, 'opacity="0.8"') +
        ink(glint(r, cx, cy, rx, ry, { from: 176, to: 244, at: 0.76, count: 58, size: 6 }), INK.paper),
    ),
    calyx(r, top, { count: 6, length: 108, width: 17, rot: -72, squash: 0.56, fill: INK.olivo, rib: INK.lima }),
    stalk([top, [top[0] + 2, top[1] - 28], [top[0] + 20, top[1] - 44]], [17, 12], INK.olivo, INK.lima),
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
