// Melocotón: one great velvety peach, gold to deep red, split by its seam, with the
// long narrow leaves of the tree. The half shows the wrinkled stone in red flesh.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, polar, stroke, swell } from "../fruit-kit.mjs";

const BODY = [
  [0, -146], [58, -172], [130, -156], [184, -96], [200, -10], [178, 78], [124, 140], [52, 170], [14, 182, 1], [-38, 166],
  [-112, 132], [-170, 68], [-192, -12], [-176, -96], [-126, -154], [-56, -170],
];

const art = {
  ground: INK.petroleo,
  draw(r) {
    const leaf = (midrib, side) => foliage(midrib, pointed(46, 0.85), { side, width: 5, teeth: 1.2, toothCount: 26, angle: 36 });
    return [
      leaf([[562, 78], [470, 24], [370, 34], [268, 108]], -1),
      leaf([[584, 68], [640, -8], [728, -30], [842, -4]], 1),
      peach(r, [548, 226], -12),
      stroke([[546, 96], [554, 64], [590, 36]], [17, 13], INK.nogal),
      half(r, [688, 434], 16, 0.8),
    ].join("");
  },
};

export default art;

function peach(r, at, rot) {
  const P = frame(at, rot, 1);
  const box = [at[0] - 200, at[1] - 190, at[0] + 210, at[1] + 190];
  const [cx, cy] = P.point(74, -18);
  const flush = (x, y) => Math.max(0, 1 - Math.hypot(x - cx, (y - cy) * 0.82) / 190);
  return mould("peach", BODY, { at, rot, shade: INK.ladrillo, lit: INK.naranja, f: 0.93 }, [
    ink(P.d(oval(-92, 4, 74, 120, { count: 13, jitter: 0.16, r })), INK.oro),
    // the red cheek, breaking into the down at its edge
    ink(smooth(oval(cx + 12, cy - 4, 106, 130, { count: 15, rot: rot + 8, jitter: 0.12, r })), INK.rojo, 'opacity="0.9"'),
    ink(smooth(oval(cx + 34, cy + 4, 64, 96, { count: 13, rot, jitter: 0.18, r })), INK.carmin),
    ink(dots(r, 420, box, [1.8, 3.8], (x, y) => flush(x, y) * (flush(x, y) < 0.66 ? 1 : 0)), INK.rojo),
    // down on the skin: a fine pale fur
    ink(dots(r, 260, box, [1.5, 2.3]), INK.rosa),
    ink(swell(P([[2, -152], [-42, -70], [-42, 40], [10, 180]]), 17), INK.ladrillo),
    ink(swell(P([[16, -140], [-24, -68], [-24, 36], [16, 160]]), 7), INK.coral),
    ink(glint(r, at[0], at[1], 196, 172, { from: 184, to: 252, at: 0.8, count: 70, size: 4 }), INK.paja),
  ].join(""));
}

function half(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const [x, y] = at;
  const spoke = polar(x, y, 92 * scale, 112 * scale);
  let rays = "";
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * 360 + r() * 8;
    rays += brush([spoke(a, 0.62), spoke(a, 0.9 + r() * 0.22)], [10, 1.5], 8);
  }
  const stone = smooth(P([[0, -84, 1], [34, -54], [50, -2], [40, 48], [0, 82], [-40, 48], [-50, -2], [-34, -54]]));
  let pits = "";
  for (const line of [[[-6, -64], [-24, -20], [-6, 14], [-20, 60]], [[12, -52], [26, -16], [12, 20], [28, 42]], [[-32, -24], [-40, 8], [-26, 38]], [[8, 28], [0, 46], [8, 66]]]) {
    pits += swell(P(line), 7);
  }
  return [
    drop(BODY, at, rot, scale, INK.siena, 13, 20),
    ink(P.d(BODY), INK.rojo),
    ink(P.d(BODY.map(([px, py, c]) => [px * 0.9, py * 0.9, c])), INK.oro),
    ink(rays, INK.rojo),
    ink(smooth(oval(x, y, 66 * scale, 100 * scale, { count: 13, rot, jitter: 0.05, r })), INK.carmin),
    ink(stone, INK.siena),
    ink(pits, INK.nogal),
    ink(swell(P([[-30, -46], [-40, -8], [-34, 30]]), 6) + disc(r, ...P.point(-14, -40), 5), INK.canela),
  ].join("");
}
