// Frambuesa: a hollow thimble of pink-red beads. One is turned to show the hole where
// it came off the cane, which a blackberry never has.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { smooth } from "../lib/shapes.mjs";
import { disc, drupes, frame, packed, stroke } from "../fruit-kit.mjs";

const PINK = { shade: INK.granate, lit: INK.carmin, spot: INK.rosa };

const art = {
  ground: INK.indigo,
  draw(r) {
    const leaf = (midrib, width, side) => foliage(midrib, pointed(width, 0.8), { side, width: 5, teeth: 4.5, toothCount: 15, fill: INK.hoja, shade: INK.verde });
    return [
      leaf([[640, 118], [566, 44], [470, 30], [380, 96]], 66, -1),
      leaf([[660, 110], [700, 20], [760, -20], [850, -20]], 58, 1),
      leaf([[672, 118], [754, 100], [820, 140], [856, 230]], 56, 1),
      stroke([[860, 40], [760, 80], [672, 118], [608, 146]], [18, 11], INK.siena),
      stroke([[672, 118], [686, 170], [704, 208]], [11, 9], INK.oliva),
      stroke([[656, 124], [600, 130], [552, 138]], [11, 9], INK.oliva),
      thimble(r, [532, 236], 30, 1.02),
      thimble(r, [714, 318], -14, 1.1),
      mouth(r, 580, 466, 112),
    ].join("");
  },
};

export default art;

/** The berry from the side, broad where it was fixed and rounded at the tip, under its calyx. */
function thimble(r, at, rot, scale) {
  const [W, H] = [92, 108];
  const P = frame(at, rot, scale);
  const half = (y) => W * Math.sqrt(Math.max(0, 1 - Math.abs(y / H) ** (y < 0 ? 4 : 2)));
  const centres = packed(r, (x, y) => Math.abs(y) <= H && Math.abs(x) <= half(y) + 3, [-W, -H + 4, W, H], 38).map(([x, y]) => P.point(x, y));
  const sepals = [-78, -40, 0, 42, 80].map((deg) => {
    const a = ((deg - 90) * Math.PI) / 180;
    const from = [Math.cos(a) * 16, -H + 6 + Math.sin(a) * 8];
    const to = [Math.cos(a) * 96, -H + 2 + Math.sin(a) * 46 + Math.abs(deg) * 0.45];
    return stroke(P([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 16], to]), (t) => 3 + 24 * Math.sin(Math.PI * Math.min(1, t * 0.82 + 0.14)) * (1 - t * 0.4), INK.olivo);
  });
  return [
    ink(P.d([[0, -H], [W * 0.82, -H * 0.82], [W, -H * 0.2], [W * 0.82, H * 0.52], [0, H], [-W * 0.82, H * 0.52], [-W, -H * 0.2], [-W * 0.82, -H * 0.82]]), INK.granate),
    drupes(r, centres, 24 * scale, PINK),
    ...sepals,
    ink(disc(r, ...P.point(0, -H + 2), 18 * scale, 12 * scale, { rot }), INK.oliva),
  ].join("");
}

/** Looking into the open end: beads in a ring round the empty middle. */
function mouth(r, cx, cy, R) {
  const centres = packed(r, (x, y) => {
    const d = Math.hypot(x, y * 1.06);
    return d > R * 0.44 && d < R * 0.95;
  }, [-R, -R, R, R], 37).map(([x, y]) => [cx + x, cy + y]);
  return [
    ink(smooth([[cx - R, cy], [cx - R * 0.7, cy - R * 0.7], [cx, cy - R], [cx + R * 0.7, cy - R * 0.7], [cx + R, cy], [cx + R * 0.7, cy + R * 0.7], [cx, cy + R], [cx - R * 0.7, cy + R * 0.7]]), INK.granate),
    ink(disc(r, cx + 3, cy + 4, R * 0.5, R * 0.46), INK.vino),
    drupes(r, centres, 24, PINK),
    ink(disc(r, cx + 5, cy + 7, R * 0.3, R * 0.27), INK.key),
    ink(disc(r, cx + 12, cy + 15, R * 0.17, R * 0.12, { rot: -20 }), INK.granate),
  ].join("");
}
