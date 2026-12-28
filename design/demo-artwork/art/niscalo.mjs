// Níscalo, the saffron milk cap of the autumn pinewoods: orange with darker rings round a sunken
// middle, a little green where it has been bruised, gills running down a short pitted stem,
// and the pine needles it was picked with.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, place, smooth } from "../lib/shapes.mjs";
import { plated } from "../lib/veg.mjs";

const art = {
  ground: INK.granate,
  draw(r) {
    return [
      needles([[380, 118, 14], [452, 318, -34], [772, 62, 122], [500, 478, 8]]),
      fromAbove(r, [556, 204], 214, 166),
      sideways(r, [664, 414], -16),
      needles([[560, 560, -26], [812, 330, 108], [420, 232, -8]]),
    ].join("");
  },
};

export default art;

/** Pine needles come in pairs from one little sheath. */
function needles(at) {
  return at
    .map(([x, y, turn]) => {
      const P = (pts) => place(pts, [x, y], turn);
      return (
        ink(brush(P([[0, 0], [58, -10], [128, -8]]), [8, 2], 16) + brush(P([[0, 2], [52, 14], [122, 30]]), [8, 2], 16), INK.oliva) +
        ink(brush(P([[4, -1], [58, -11], [104, -10]]), [3.4, 1.2], 12), INK.lima) +
        ink(brush(P([[-14, 0], [8, 1]]), [12, 10], 6), INK.cuero)
      );
    })
    .join("");
}

function fromAbove(r, [cx, cy], rx, ry) {
  const edge = (f, dx = 0, dy = 0, jitter = 0.03) => smooth(oval(cx + dx, cy + dy, rx * f, ry * f, { count: 16, rot: -10, jitter, r }));
  const cap = edge(1);
  // the zones: broken rings, each an arc or two
  const at = (a, f) => [cx + 16 + Math.cos(a) * rx * f, cy - 8 + Math.sin(a) * ry * f];
  let zones = "";
  for (const [f, from, to, w] of [
    [0.34, 0.4, 3.4, 12], [0.34, 3.9, 5.9, 9], [0.54, 1.4, 4.4, 14], [0.54, 4.9, 6.9, 12], [0.73, -0.2, 2.2, 15], [0.73, 2.7, 5.2, 13],
    [0.89, 0.8, 2.6, 9], [0.89, 3.2, 4.0, 8],
  ]) {
    const arc = Array.from({ length: 6 }, (_, i) => at(from + ((to - from) * i) / 5, f + (r() - 0.5) * 0.04));
    zones += brush(arc, (t) => w * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.07)) + 1, 30);
  }
  return [
    ink(edge(1, 12, 22), INK.ladrillo),
    ink(cap, INK.teja),
    inside(
      "milkcap",
      cap,
      ink(edge(0.95, -12, -12), INK.naranja) +
        ink(zones, INK.teja) +
        // the hollow: shaded on its upper wall, lit on the far one
        ink(smooth(oval(cx + 16, cy - 8, rx * 0.23, ry * 0.2, { count: 11, rot: -10, jitter: 0.08, r })), INK.ladrillo) +
        ink(smooth(oval(cx + 23, cy - 1, rx * 0.18, ry * 0.14, { count: 10, rot: -10, jitter: 0.1, r })), INK.teja) +
        ink(brush([[cx - 12, cy + 16], [cx + 24, cy + 30], [cx + 60, cy + 12]], (t) => 11 * Math.sin(Math.PI * t) + 1, 20), INK.oro) +
        // verdigris where it was handled
        ink(smooth(oval(cx - 128, cy + 56, 30, 16, { count: 13, rot: 24, jitter: 0.34, r })) + smooth(oval(cx + 140, cy + 70, 18, 12, { count: 11, jitter: 0.34, r })), INK.olivo, 'opacity="0.85"') +
        ink(dots(r, 26, [cx - 160, cy + 20, cx - 80, cy + 100], [2, 4]), INK.olivo) +
        ink(dots(r, 120, [cx - rx, cy - ry, cx + rx, cy + ry], [1.6, 3], (x, y) => Math.max(0, (x - cx) / rx + (y - cy) / ry)), INK.ladrillo),
    ),
    // the lip rolls under
    ink(brush([at(3.5, 0.97), at(4.0, 0.99), at(4.6, 0.98), at(5.2, 0.96)], (t) => 14 * Math.sin(Math.PI * t) + 1, 30), INK.oro),
  ].join("");
}

/** Lying on its side: the funnel of gills and the stubby stem. */
function sideways(r, at, rot) {
  const P = (pts) => place(pts, at, rot);
  const funnel = smooth(P([[-158, -44], [-92, -76], [0, -86], [92, -76], [158, -44], [112, -6], [56, 36], [42, 66], [-42, 66], [-56, 36], [-112, -6]]));
  const stem = smooth(P([[-44, 46], [44, 46], [40, 108], [52, 150], [20, 172], [-28, 170], [-48, 144], [-36, 100]]));
  let dark = "";
  let pale = "";
  for (let i = 0; i <= 20; i++) {
    const u = i / 20 - 0.5;
    const line = brush(P([[u * 286, -46 + Math.abs(u) * 24], [u * 148, 6], [u * 74, 62]]), [8, 2.5], 16);
    if (i % 2) dark += line;
    else pale += line;
  }
  let pits = "";
  for (const [x, y, s] of [[-18, 92, 1], [16, 112, 0.8], [-8, 134, 0.9], [24, 144, 0.7], [-26, 120, 0.6], [14, 80, 0.6]]) {
    pits += smooth(oval(...P([[x, y]])[0].slice(0, 2), 9 * s, 7 * s, { count: 7, jitter: 0.24, r }));
  }
  return [
    ink(smooth(place([[-158, -44], [0, -96], [158, -44], [56, 36], [44, 108], [20, 172], [-36, 166], [-44, 66], [-112, -6]], [at[0] + 12, at[1] + 20], rot)), INK.umbria),
    plated(
      "milkstem",
      stem,
      INK.teja,
      ink(smooth(P([[-44, 40], [14, 40], [12, 108], [20, 176], [-60, 176]])), INK.naranja) + ink(pits, INK.ladrillo),
    ),
    ink(funnel, INK.naranja),
    inside("milkgills", funnel, ink(dark, INK.teja) + ink(pale, INK.oro)),
    // the edge of the cap above the gills
    ink(brush(P([[-158, -44], [-92, -74], [0, -84], [92, -74], [158, -44]]), (t) => 28 * Math.sin(Math.PI * t) + 6, 40), INK.teja),
    ink(brush(P([[-146, -52], [-88, -78], [0, -90], [80, -80]]), (t) => 9 * Math.sin(Math.PI * t) + 1, 30), INK.naranja),
  ].join("");
}
