// Mora: a long knot of glossy black beads on a thorny bramble, beside one still red and
// one still green, as they ripen on the same cane.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { smooth } from "../lib/shapes.mjs";
import { disc, drupes, frame, packed, stroke } from "../fruit-kit.mjs";

const BLACK = { shade: INK.key, lit: INK.ciruela, spot: INK.lila };
const RED = { shade: INK.granate, lit: INK.rojo, spot: INK.rosa };
const GREEN = { shade: INK.aceite, lit: INK.lima, spot: INK.brote };

const art = {
  ground: INK.lila,
  draw(r) {
    const leaf = (midrib, width, side) => foliage(midrib, pointed(width, 0.8), { side, width: 5, teeth: 5.5, toothCount: 16, fill: INK.verde, shade: INK.bosque });
    const cane = [[850, 36], [736, 64], [620, 72], [520, 40], [452, -14]];
    const thorns = [[782, 46, -1], [702, 74, 1], [640, 62, -1], [560, 62, 1], [500, 24, -1]].map(([x, y, s]) =>
      ink(smooth([[x - 11, y, 1], [x + 9, y + s * 30, 1], [x + 11, y, 1]]), INK.siena),
    );
    return [
      leaf([[612, 74], [540, 100], [452, 96], [368, 34]], 58, 1),
      leaf([[724, 68], [690, -2], [620, -36], [540, -30]], 46, -1),
      leaf([[768, 62], [840, 104], [858, 178], [840, 270]], 50, 1),
      stroke(cane, [22, 13], INK.siena),
      ...thorns,
      stroke([[596, 72], [566, 108], [560, 158]], [10, 8], INK.oliva),
      stroke([[664, 72], [690, 130], [692, 206]], [11, 8], INK.oliva),
      stroke([[748, 62], [786, 96], [792, 152]], [9, 7], INK.oliva),
      stroke([[652, 72], [630, 180], [606, 316]], [10, 8], INK.oliva),
      berry(r, [792, 198], -12, 0.62, GREEN),
      berry(r, [552, 236], 16, 0.96, RED),
      berry(r, [704, 306], -10, 1.18, BLACK),
      berry(r, [598, 430], 14, 1.14, BLACK),
    ].join("");
  },
};

export default art;

function berry(r, at, rot, scale, inks) {
  const [W, H] = [68, 98];
  const P = frame(at, rot, scale);
  const half = (y) => W * Math.sqrt(Math.max(0, 1 - Math.abs(y / H) ** (y < 0 ? 3.4 : 2.2)));
  const centres = packed(r, (x, y) => Math.abs(y) <= H && Math.abs(x) <= half(y) + 3, [-W, -H + 4, W, H], 36).map(([x, y]) => P.point(x, y));
  // five narrow sepals turned back over the cane end
  const sepals = [-100, -52, 0, 52, 100].map((deg) => {
    const a = ((deg - 90) * Math.PI) / 180;
    const to = [Math.cos(a) * 62, -H + 4 + Math.sin(a) * 40 + Math.abs(deg) * 0.34];
    return stroke(P([[0, -H - 2], [to[0] * 0.6, to[1] - 10], to]), (t) => 3 + 17 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.18)) * (1 - t * 0.45), INK.olivo);
  });
  return [
    ink(P.d([[0, -H], [W * 0.84, -H * 0.76], [W, -H * 0.1], [W * 0.74, H * 0.62], [0, H], [-W * 0.74, H * 0.62], [-W, -H * 0.1], [-W * 0.84, -H * 0.76]]), inks.shade),
    drupes(r, centres, 24 * scale, inks),
    ...sepals,
    ink(disc(r, ...P.point(0, -H - 2), 13 * scale, 10 * scale), INK.oliva),
  ].join("");
}
