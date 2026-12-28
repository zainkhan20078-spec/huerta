// Calabaza: the big ribbed orange pumpkin under its woody stalk, with a wedge cut out of another
// to show the thick flesh and the cavity full of flat pale seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.bosque,
  draw(r) {
    return [pumpkin(r, 556, 214), wedge(r, [604, 468], -12), stalk(r)].join("");
  },
};

export default art;

function stalk(r) {
  return [
    ink(brush([[560, 92], [558, 52], [574, 18], [612, -6]], [56, 34], 30), INK.aceite),
    ink(brush([[546, 90], [544, 52], [562, 20], [598, 0]], [13, 8], 30), INK.oliva),
    ink(brush([[572, 92], [572, 58], [586, 28], [616, 8]], [9, 6], 30), INK.umbria),
    ink(smooth(oval(614, -8, 15, 21, { count: 8, rot: 50, r })), INK.arcilla),
    // where it joins, flaring into the ribs
    ink(smooth([[504, 98], [538, 76], [584, 76], [622, 100], [592, 96], [566, 108], [540, 96]]), INK.olivo),
  ].join("");
}

/** Ribs painted from the outside in, so each one laps over the last. */
function pumpkin(r, cx, cy) {
  // [offset from the middle, half width, half height]
  const ribs = [[-188, 84, 134], [188, 84, 134], [-128, 100, 152], [128, 100, 152], [-62, 96, 162], [62, 96, 162], [0, 82, 168]];
  return ribs
    .map(([dx, rx, ry], i) => {
      const body = smooth(oval(cx + dx, cy + (ry < 140 ? 12 : 0), rx, ry, { count: 12, jitter: 0.015, r }));
      const x = cx + dx;
      return [
        ink(smooth(oval(x + 9, cy + 12 + (ry < 140 ? 12 : 0), rx, ry, { count: 12, r })), INK.ladrillo),
        ink(body, INK.teja),
        inside(
          `rib-${i}`,
          body,
          ink(smooth(oval(x - rx * 0.16, cy - ry * 0.08, rx * 0.86, ry * 0.94, { count: 12, jitter: 0.015, r })), INK.naranja) +
            ink(brush([[x - rx * 0.12, cy - ry * 0.82], [x - rx * 0.54, cy - ry * 0.2], [x - rx * 0.46, cy + ry * 0.5]], (t) => 26 * Math.sin(Math.PI * t) + 1, 24), INK.oro) +
            ink(dots(r, 40, [x - rx, cy - ry, x + rx, cy + ry + 20], [1.8, 3.2], (px, py) => Math.max(0, (px - x) / rx + (py - cy) / ry - 0.1)), INK.ladrillo),
        ),
      ].join("");
    })
    .concat(ink(glint(r, cx - 112, cy - 16, 96, 140, { from: 166, to: 236, at: 0.7, count: 34, size: 5 }), INK.paja))
    .join("");
}

/** A slice from stalk to foot: rind, deep flesh, and seeds tangled in their stringy hollow. */
function wedge(r, at, rot) {
  const P = (pts) => place(pts, at, rot);
  const outer = [[-204, -34, 1], [-170, 34], [-104, 82], [-16, 104], [78, 94], [154, 52], [200, -18, 1], [132, -34], [56, -40], [-30, -42], [-118, -40]];
  const layer = (fx, fy, dy) => smooth(P(outer.map(([x, y, c]) => [x * fx, y * fy + dy, c])));
  // loose threads looping across the hollow
  let strings = "";
  for (const [x, y, w] of [[-130, -26, 56], [-86, -4, 74], [-34, -28, 62], [6, -6, 80], [58, -30, 66], [92, -10, 48], [-60, 14, 52], [28, 16, 50]]) {
    strings += brush(P([[x, y], [x + w * 0.3, y + 20 + r() * 8], [x + w * 0.66, y - 6 + r() * 14], [x + w, y + 8 - r() * 16]]), [8, 2], 20);
  }
  // flat seeds, each lying its own way, in a few uneven clumps: never a row
  const lie = [[-112, -12, 58], [-88, 6, -24], [-72, -20, 12], [-30, 2, 104], [-6, -16, -48], [2, 16, 36], [46, -4, -76], [72, -22, 20], [78, 4, 84]];
  const seeds = lie
    .map(([x, y, turn]) => smooth(place([[0, -15, 1], [8.5, -3], [7, 10], [-7, 10], [-8.5, -3]], P([[x, y]])[0], turn + rot)))
    .join("");
  return [
    ink(smooth(place(outer, [at[0] + 12, at[1] + 20], rot)), INK.ladrillo),
    ink(smooth(P(outer)), INK.teja),
    ink(layer(0.95, 0.88, -5), INK.oro),
    ink(layer(0.86, 0.66, -12), INK.naranja),
    ink(smooth(P([[-146, -30], [-70, 26], [20, 34], [106, 14], [148, -28], [60, -34], [-44, -36]])), INK.teja),
    ink(strings, INK.oro),
    ink(seeds, INK.cream),
  ].join("");
}
