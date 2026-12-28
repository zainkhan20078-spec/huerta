// Aceituna Empeltre, the black olive of Aragón: long, lopsided, pointed, purple to
// black, on a sprig of narrow leaves that are dark above and silver beneath.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, leaf, oval, place, smooth } from "../lib/shapes.mjs";

// one side fuller than the other, which is the mark of the variety
const OLIVE = [
  [6, -96, 1], [34, -72], [56, -28], [58, 22], [40, 68], [8, 90], [-24, 80], [-42, 46], [-44, 4], [-34, -36], [-16, -70],
];

const art = {
  ground: INK.turquesa,
  draw(r) {
    const stalks = [
      [[560, 82], [520, 118], [486, 156]],
      [[618, 84], [604, 150], [588, 214]],
      [[700, 72], [700, 120], [684, 170]],
      [[738, 64], [766, 160], [756, 282]],
      [[618, 100], [672, 210], [668, 316]],
    ];
    return [
      ...[
        [[540, 92], [470, 30], [384, 4], [296, 20]],
        [[520, 100], [440, 132], [348, 146], [246, 118]],
        [[652, 72], [620, 30], [560, -6], [480, -30]],
        [[668, 74], [714, 24], [770, -4], [838, -12]],
        [[730, 66], [784, 90], [820, 144], [830, 216]],
        [[590, 92], [530, 40], [520, -20], [540, -60]],
      ].map((midrib, i) => blade(midrib, i % 3 === 1)),
      ink(brush([[840, 24], [740, 62], [640, 76], [548, 90], [500, 112]], [26, 9]), INK.nogal),
      ink(stalks.map((s) => brush(s, [9, 6])).join(""), INK.olivo),
      olive(r, "a", [480, 222], 20, 1.0, INK.ciruela, INK.key),
      olive(r, "b", [686, 234], -6, 0.96, INK.vino, INK.ciruela),
      olive(r, "c", [584, 292], 8, 1.08, INK.key, INK.key),
      olive(r, "d", [762, 356], -14, 1.04, INK.ciruela, INK.key),
      // hangs behind the one above it, so it needs no stalk of its own
      olive(r, "f", [628, 484], 40, 0.98, INK.ciruela, INK.key),
      olive(r, "e", [662, 400], 14, 1.14, INK.key, INK.key),
      blade([[512, 108], [430, 170], [392, 250], [386, 348]], true),
    ].join("");
  },
};

export default art;

function blade(midrib, underside) {
  const half = (t) => 33 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.85))), 0.85);
  const b = leaf(midrib, half, { steps: 50 });
  return [ink(b.d, underside ? INK.salvia : INK.olivo), ink(b.halfD(1), underside ? INK.paper : INK.verde, underside ? 'opacity="0.45"' : ""), ink(brush(midrib, [6, 1]), underside ? INK.olivo : INK.salvia)].join("");
}

function olive(r, id, [x, y], rot, scale, skin, shade) {
  const P = (pts) => place(pts, [x, y], rot, scale);
  const body = smooth(P(OLIVE));
  return [
    ink(body, shade),
    inside(
      `olive-${id}`,
      body,
      ink(smooth(P(OLIVE.map(([px, py, c]) => [px * 0.9 - 12, py * 0.93 - 8, c]))), skin) +
        // the dull bloom of a ripe olive, stippled rather than shone
        ink(dots(r, 22, [x - 66, y - 96, x + 12, y + 30], [1.8, 3.4], (px, py) => Math.max(0, 1 - Math.hypot(px - x + 22, py - y + 28) / 44)), INK.lila) +
        ink(brush(P([[26, -34], [36, 8], [24, 46]]), (t) => 6 * Math.sin(Math.PI * t)), INK.violeta),
    ),
    ink(smooth(oval(...P([[-2, -72]])[0], 9 * scale, 7 * scale, { count: 6, rot, r })), INK.cuero),
  ].join("");
}
