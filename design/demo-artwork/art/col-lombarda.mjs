// Col lombarda: purple through, and cut to show the white maze of its folded
// leaves, which nothing else in the shop has.
import { wrapper } from "../lib/greens.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth, spine } from "../lib/shapes.mjs";

const art = {
  ground: INK.salvia,
  draw(r) {
    const head = smooth(oval(676, 186, 168, 164, { count: 12, jitter: 0.015, r }));
    return [
      wrapper([[680, 360], [580, 250], [530, 130], [530, 10]], 96, { fill: INK.violeta, shade: INK.ciruela, rib: INK.lila }),
      wrapper([[700, 350], [790, 250], [820, 140], [810, 20]], 90, { fill: INK.violeta, shade: INK.ciruela, rib: INK.lila, phase: 2 }),
      ink(head, INK.ciruela),
      inside("redcab", head, ink(smooth(oval(648, 158, 154, 148, { count: 12, r })), INK.violeta) + ink([[[540, 180], [600, 80], [700, 40], [790, 90]], [[800, 120], [730, 190], [690, 290], [700, 360]], [[600, 130], [640, 200], [610, 280]]].map((l) => brush(l, (t) => 15 * Math.sin(Math.PI * t))).join(""), INK.lila)),
      cut(r, 546, 312),
    ].join("");
  },
};

export default art;

/** The cut face: purple, packed with crumpled white folds round a pale core. */
function cut(r, cx, cy) {
  const outline = [[0, -190], [78, -174], [146, -126], [186, -48], [184, 42], [146, 116], [84, 160], [26, 178], [-26, 178], [-84, 160], [-148, 116], [-186, 42], [-188, -48], [-146, -126], [-80, -174]];
  const face = smooth(outline.map(([x, y]) => [cx + x, cy + y]));
  // nested crumpled leaves: each a wandering arch from the core
  let folds = "";
  const layers = [0.9, 0.76, 0.62, 0.48, 0.34, 0.21];
  for (const [i, f] of layers.entries()) {
    const points = [];
    const steps = 16;
    for (let k = 0; k <= steps; k++) {
      const a = Math.PI * (0.62 + (k / steps) * 1.76);
      const crumple = 1 + (k % 2 ? 1 : -1) * (0.05 + r() * 0.07) * (i < 4 ? 1 : 0.6);
      points.push([cx + Math.cos(a) * 178 * f * crumple, cy + 16 + Math.sin(a) * 176 * f * crumple]);
    }
    const line = spine(points, 90).map((p) => [p.x, p.y]);
    folds += brush(line, (t) => (13 - i) * (0.35 + 0.65 * Math.sin(Math.PI * t)), 90);
  }
  const core = smooth([[cx - 40, cy + 178], [cx - 20, cy + 96], [cx - 2, cy + 46], [cx + 14, cy + 92], [cx + 36, cy + 178]]);
  return [
    ink(smooth(outline.map(([x, y]) => [cx + x + 16, cy + y + 24])), INK.key, 'opacity="0.35"'),
    ink(face, INK.ciruela),
    inside("cutcab", face, ink(folds, INK.paper) + ink(core, INK.paper) + ink([-1, 1].map((s) => brush([[cx + s * 8, cy + 90], [cx + s * 44, cy + 130], [cx + s * 96, cy + 148]], [10, 3])).join(""), INK.paper) + ink(brush([[cx - 4, cy + 80], [cx, cy + 130], [cx - 2, cy + 176]], [5, 9]), INK.lila)),
  ].join("");
}
