// Tomate Cherry: many small round tomatoes heaped in a paper cone, each with its tiny star of a
// calyx (which keeps them from reading as cherries), and one cut in two.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { calyx, pip, plated } from "../lib/veg.mjs";

const art = {
  ground: INK.petroleo,
  draw(r) {
    // [x, y, radius, ripeness, calyx turn], back of the heap first
    const heap = [
      [574, 112, 58, 0, -70], [686, 100, 56, 1, 40], [486, 182, 58, 0, 10], [780, 168, 58, 0, -20],
      [568, 208, 66, 0, -110], [686, 190, 66, 0, 70], [790, 264, 60, 2, 120], [492, 282, 62, 1, -40],
      [612, 292, 68, 0, 25], [722, 284, 66, 0, -85], [540, 340, 56, 0, 140], [668, 350, 58, 0, 5], [786, 338, 54, 0, -30],
    ];
    const rim = [[462, 318], [520, 356], [650, 380], [780, 360], [846, 300]];
    const cone = smooth([[462, 318, 1], [530, 358], [652, 380], [778, 362], [848, 298, 1], [752, 500], [690, 620, 1], [640, 540]]);
    return [
      // the back of the cone, seen into
      ink(smooth([[462, 320, 1], [512, 250], [650, 220], [790, 236], [848, 298, 1], [700, 340]]), INK.cuero),
      ...heap.map(([x, y, R, ripe, turn], i) => cherry(r, i, x, y, R, ripe, turn)),
      // the turned edge of the paper, so the cone holds its shape on the pale ground
      ink(brush([[464, 322], [556, 448], [640, 560], [690, 628]], [30, 16], 30), INK.cuero),
      ink(cone, INK.canela),
      inside(
        "cone",
        cone,
        // lit side, the overlap of the wrapped paper, and its printed stripes
        ink(smooth([[440, 300, 1], [650, 374], [760, 352], [686, 640, 1], [620, 560]]), INK.cream) +
          ink(brush([[830, 300], [752, 420], [662, 596]], [30, 6]), INK.canela) +
          ink(brush([[824, 298], [748, 414], [664, 586]], [8, 2]), INK.paper) +
          ink([[500, 0], [566, 1], [634, 2], [704, 3]].map(([x]) => brush([[x, 360], [x + 40, 440], [x + 96, 560]], [15, 9])).join(""), INK.arcilla) +
          ink(dots(r, 70, [460, 300, 860, 600], [1.6, 3]), INK.cuero),
      ),
      // the turned-over lip
      ink(brush(rim, [19, 15], 60), INK.paper),
      ink(brush(rim.map(([x, y]) => [x, y + 13]), [6, 4], 60), INK.cuero),
      // one spilled, one cut
      cherry(r, "out", 598, 520, 56, 0, -60),
      cut(r, 746, 512, 74),
    ].join("");
  },
};

export default art;

function cherry(r, id, x, y, R, ripe, turn) {
  const [shade, skin, light] = [
    [INK.granate, INK.rojo, INK.rosa],
    [INK.ladrillo, INK.teja, INK.rosa],
    [INK.teja, INK.naranja, INK.paja],
  ][ripe];
  const body = smooth(oval(x, y, R, R * 0.97, { count: 9, jitter: 0.012, r }));
  const a = (turn * Math.PI) / 180;
  const top = [x + Math.cos(a) * R * 0.42, y + Math.sin(a) * R * 0.34 - R * 0.34];
  return [
    plated(
      `cherry-${id}`,
      body,
      shade,
      ink(smooth(oval(x - R * 0.16, y - R * 0.16, R * 0.97, R * 0.93, { count: 9, r })), skin) +
        ink(glint(r, x, y, R, R, { from: 178, to: 252, at: 0.68, band: 0.09, count: 18, size: 5.6 }), light),
    ),
    ink(pip(top[0], top[1] + 3, R * 0.19, R * 0.13), shade),
    calyx(r, top, { count: 5, length: R * 0.66, width: R * 0.2, rot: turn, squash: 0.7, rib: null }),
    ink(brush([top, [top[0] + 4, top[1] - R * 0.24], [top[0] + 12, top[1] - R * 0.34]], [9, 6]), INK.lima),
  ].join("");
}

/** A halved one: two chambers, the way the little ones are made. */
function cut(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.94, { count: 10, jitter: 0.012, r }));
  const side = (s) => smooth([[cx + s * 8, cy - R * 0.66], [cx + s * R * 0.62, cy - R * 0.36], [cx + s * R * 0.7, cy + R * 0.16], [cx + s * R * 0.48, cy + R * 0.54], [cx + s * 8, cy + R * 0.66], [cx + s * 12, cy]]);
  let seeds = "";
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) seeds += pip(cx + s * R * (0.34 + (i % 2) * 0.12), cy + R * (-0.36 + i * 0.24), 7, 5.2, s * (30 + i * 20));
  }
  return [
    ink(ring(1, 9, 15), INK.granate),
    ink(ring(1), INK.rojo),
    ink(ring(0.84), INK.coral),
    ink(side(1) + side(-1), INK.granate),
    ink(seeds, INK.paja),
  ].join("");
}
