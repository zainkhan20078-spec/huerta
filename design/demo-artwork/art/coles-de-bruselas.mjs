// Coles de Bruselas: still on the stalk, which is the unmistakable way to see
// them, with two loose ones, one halved.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.granate,
  draw(r) {
    const along = (t) => [770 - 360 * t, 600 - 620 * t];
    const out = [ink(brush([along(-0.05), along(0.35), along(0.7), along(1.08)], [72, 44]), INK.oliva)];
    // pairs climbing the stalk, smaller towards the top
    const spots = [
      [0.95, -34, 40], [0.9, 40, 44], [0.8, -52, 54], [0.73, 54, 56], [0.63, -58, 62], [0.56, 62, 66], [0.45, -66, 68], [0.38, 66, 68], [0.27, -64, 70], [0.2, 68, 68], [0.86, 6, 40], [0.66, 8, 54], [0.46, 4, 62], [0.26, 2, 62], [0.08, -52, 66], [0.05, 46, 64],
    ];
    out.push(ink(brush([along(0.02), along(0.5), along(1.02)], [20, 10]), INK.brote));
    for (const [i, [t, off, size]] of spots.entries()) {
      const [x, y] = along(t);
      out.push(sprout(r, `s${i}`, x + off * 0.86, y + off * 0.5, size));
    }
    out.push(sprout(r, "loose", 758, 214, 62), halved(r, 724, 402, 74));
    return out.join("");
  },
};

export default art;

/** A tiny cabbage: cupped outer leaves folded one over another. */
function sprout(r, id, x, y, size) {
  const shape = smooth(oval(x, y, size * 0.96, size, { count: 10, jitter: 0.03, r }));
  const cup = (dx, w) => smooth([[x + dx - w, y - size * 0.5], [x + dx - w * 0.3, y + size * 0.1], [x + dx + w * 0.1, y + size], [x + dx + w * 0.9, y + size * 0.3], [x + dx + w, y - size * 0.55], [x + dx + w * 0.2, y - size * 0.25]]);
  return [
    ink(smooth(oval(x + 7, y + 12, size, size, { count: 10, r })), INK.key, 'opacity="0.35"'),
    ink(shape, INK.hoja),
    inside(
      id,
      shape,
      ink(smooth(oval(x - size * 0.16, y - size * 0.2, size * 0.84, size * 0.84, { count: 10, r })), INK.lima) +
        ink(cup(-size * 0.55, size * 0.62), INK.olivo) +
        ink(cup(size * 0.52, size * 0.6), INK.verde) +
        ink(brush([[x - size * 0.66, y - size * 0.35], [x - size * 0.45, y + size * 0.15], [x - size * 0.2, y + size * 0.8]], [6, 2]) + brush([[x + size * 0.62, y - size * 0.4], [x + size * 0.36, y + size * 0.1], [x + size * 0.2, y + size * 0.8]], [6, 2]) + brush([[x - size * 0.05, y + size * 0.55], [x + size * 0.02, y - size * 0.1], [x - size * 0.1, y - size * 0.7]], [7, 1]), INK.brote),
    ),
  ].join("");
}

function halved(r, x, y, size) {
  const ring = (f) => smooth(oval(x, y + (1 - f) * 22, size * 0.92 * f, size * f, { count: 11, jitter: 0.02, r }));
  return [
    ink(smooth(oval(x + 10, y + 16, size, size, { count: 11, r })), INK.key, 'opacity="0.35"'),
    ink(ring(1), INK.verde),
    ink(ring(0.86), INK.brote),
    ink(ring(0.68), INK.lima),
    ink(ring(0.62), INK.paja),
    ink(ring(0.42), INK.lima),
    ink(ring(0.36), INK.brote),
    ink(smooth([[x - 20, y + size * 0.98], [x - 8, y + size * 0.3], [x, y + size * 0.02], [x + 8, y + size * 0.3], [x + 20, y + size * 0.98]]), INK.cream),
  ].join("");
}
