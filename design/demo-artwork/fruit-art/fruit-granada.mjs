// Granada: leathery red skin running to gold, the pointed crown, and a piece broken
// out of it packed with garnet seeds in their cream pith.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { dots, glint, oval, poly, smooth } from "../lib/shapes.mjs";
import { disc, mould, packed, pip, stroke } from "../fruit-kit.mjs";

const BODY = [
  [-28, -158], [34, -160], [78, -172], [136, -144], [182, -82], [194, 6], [172, 90], [112, 148], [32, 170], [-54, 164],
  [-126, 126], [-176, 56], [-188, -30], [-160, -108], [-98, -152], [-58, -170],
];

const art = {
  ground: INK.lavanda,
  draw(r) {
    const at = [556, 228];
    return [
      foliage([[560, 66], [484, 22], [402, 30], [326, 100]], pointed(34, 0.9), { side: -1, width: 5 }),
      foliage([[566, 62], [640, 6], [720, -4], [808, 34]], pointed(34, 0.9), { side: 1, width: 5 }),
      crown(),
      mould("granada", BODY, { at, shade: INK.granate, lit: INK.rojo, f: 0.92, dx: -18, dy: -16 }, [
        ink(smooth(oval(478, 250, 74, 112, { count: 13, rot: 14, jitter: 0.1, r })), INK.coral),
        ink(smooth(oval(456, 262, 40, 84, { count: 11, rot: 16, jitter: 0.12, r })), INK.oro, 'opacity="0.8"'),
        ink(dots(r, 90, [430, 130, 590, 380], [2, 4.2], (x, y) => Math.max(0, 1 - Math.hypot(x - 490, (y - 256) * 0.7) / 104)), INK.coral),
        ink(dots(r, 160, [360, 80, 760, 400], [1.8, 3.4]), INK.ladrillo),
        ink(glint(r, at[0], at[1], 190, 166, { from: 186, to: 260, at: 0.76, count: 64 }), INK.rosa),
      ].join("")),
      broken(r, 672, 436),
      // seeds that have dropped out
      [[524, 512, -40], [556, 548, 30], [812, 556, 64], [516, 560, 8]].map(([x, y, a]) => aril(r, x, y, 27, a)).join(""),
    ].join("");
  },
};

export default art;

/** The dried flower tube that stands on top, its points flared. */
function crown() {
  const shape = [[518, 82], [506, 40], [478, 2, 1], [520, 24], [536, 30], [548, -12, 1], [564, 30], [580, 24], [628, -4, 1], [606, 42], [598, 82], [560, 96]];
  return ink(smooth(shape), INK.ladrillo) + ink(smooth([[526, 74], [516, 46], [502, 26], [528, 42], [546, 44], [552, 18], [562, 46], [584, 42], [606, 22], [590, 50], [586, 76], [558, 86]]), INK.teja);
}

function aril(r, x, y, size, rot) {
  return ink(pip(x, y, size * 1.34, size, rot), INK.granate) + ink(pip(x - 2.5, y - 2.5, size, size * 0.7, rot), INK.carmin) + ink(disc(r, x - 5, y - 5, size * 0.13), INK.rosa);
}

/** A wedge torn from the fruit, seed side up: clusters of seeds walled by pith. */
function broken(r, cx, cy) {
  const rim = [[-160, -34, 1], [-92, -86], [-4, -104], [84, -88], [150, -40, 1], [136, 40], [86, 100], [6, 126], [-78, 112], [-138, 54]];
  const at = (f, dx = 0, dy = 0) => smooth(rim.map(([x, y, c]) => [cx + dx + x * f, cy + dy + y * f, c]));
  const face = at(0.86, 0, 2);
  const seeds = packed(r, (x, y) => (x / 140) ** 2 + ((y - 4) / 108) ** 2 < 1, [-140, -100, 140, 110], 31)
    .map(([x, y]) => aril(r, cx + x, cy + y, 29, (Math.atan2(y + 150, x) * 180) / Math.PI - 90 + (r() - 0.5) * 40))
    .join("");
  return [
    ink(at(1, 12, 22), INK.granate),
    ink(at(1), INK.rojo),
    ink(at(0.93, 0, 1), INK.cream),
    inside(
      "granada-face",
      face,
      ink(face, INK.vino) +
        seeds +
        // the thin walls that part the seeds into chambers
        ink(poly([[cx - 150, cy - 40], [cx - 40, cy - 6], [cx + 4, cy + 40], [cx + 12, cy + 130], [cx - 4, cy + 130], [cx - 16, cy + 44], [cx - 56, cy + 8], [cx - 156, cy - 26]]), INK.cream) +
        ink(poly([[cx + 6, cy + 36], [cx + 46, cy - 14], [cx + 148, cy - 52], [cx + 156, cy - 38], [cx + 58, cy - 2], [cx + 18, cy + 48]]), INK.cream),
    ),
    stroke([[cx - 14, cy - 96], [cx - 6, cy - 50], [cx - 36, cy - 6]], [13, 6], INK.cream),
  ].join("");
}
