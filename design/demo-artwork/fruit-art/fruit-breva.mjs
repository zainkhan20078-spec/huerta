// Breva: the fig of early summer, big and long-necked like a pear, green at the neck
// running to purple. Two lie on a fig leaf; the split one is paler inside than a higo.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, smooth } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, packed, pip, shrink, stroke, swell } from "../fruit-kit.mjs";

const BODY = [
  [0, -186], [20, -180], [28, -148], [34, -110], [58, -66], [92, -10], [100, 52], [80, 104], [40, 132], [0, 138],
  [-40, 132], [-80, 104], [-100, 52], [-92, -10], [-58, -66], [-34, -110], [-28, -148], [-20, -180],
];

const art = {
  ground: INK.arcilla,
  draw(r) {
    return [
      leaf(r),
      breva(r, "a", [534, 238], -52, 1.02),
      breva(r, "b", [704, 228], 24, 1.08),
      split(r, [656, 446], -70, 0.96),
    ].join("");
  },
};

export default art;

function breva(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  const ribs = [-62, -24, 20, 64].map((x) => swell(P([[x * 0.1, -170], [x * 0.4, -96], [x, 26], [x * 0.66, 128]]), 4.5)).join("");
  const box = [at[0] - 200 * scale, at[1] - 200 * scale, at[0] + 200 * scale, at[1] + 200 * scale];
  return [
    mould(`breva-${id}`, BODY, { at, rot, scale, shade: INK.ciruela, lit: INK.violeta, f: 0.92, dx: -14, dy: -13 }, [
      ink(P.d([[-70, -6], [0, 24], [74, 0], [88, 66], [50, 120], [-24, 130], [-84, 80]]), INK.vino),
      // the green neck fading out
      ink(P.d([[0, -192], [34, -170], [44, -108], [66, -58], [28, -74], [4, -46], [-22, -72], [-66, -56], [-44, -108], [-34, -170]]), INK.olivo),
      ink(dots(r, 200, box, [2, 4], (x, y) => {
        const [mx, my] = P.point(0, -58);
        return Math.max(0, 1 - Math.hypot(x - mx, y - my) / (66 * scale));
      }), INK.olivo),
      ink(ribs, INK.lila, 'opacity="0.45"'),
      ink(dots(r, 70, box, [1.5, 2.6]), INK.brote),
    ].join("")),
    stroke(P([[0, -180], [2, -202], [18, -218]]), [22, 15], INK.olivo),
    ink(disc(r, ...P.point(0, 132), 14, 9, { rot }), INK.nogal),
  ].join("");
}

function split(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const pulp = shrink(BODY, 0.66, 0.6).map(([x, y]) => [x, y + 20]);
  const seeds = packed(r, (x, y) => (x / 52) ** 2 + (y / 66) ** 2 < 1, [-52, -66, 52, 66], 23)
    .map(([x, y]) => pip(...P.point(x, y + 36), 12, 8, rot + (r() - 0.5) * 80))
    .join("");
  return [
    drop(BODY, at, rot, scale, INK.ciruela, 12, 18),
    ink(P.d(BODY), INK.violeta),
    ink(P.d(shrink(BODY, 0.9, 0.93)), INK.cream),
    ink(P.d(pulp), INK.rosa),
    ink(P.d(shrink(pulp, 0.56, 0.62).map(([x, y]) => [x, y + 8])), INK.coral),
    ink(swell(P([[0, -130], [0, -60], [0, 0]]), 8), INK.arcilla),
    ink(seeds, INK.oro),
    stroke(P([[0, -182], [2, -204], [16, -218]]), [20, 14], INK.olivo),
  ].join("");
}

/** The big rough leaf they are laid on. */
function leaf(r) {
  const outline = [
    [700, 388], [628, 342], [504, 368], [516, 292], [396, 252], [398, 172], [500, 184], [528, 196], [470, 86], [526, 34],
    [610, 96], [608, -6], [696, -32], [724, 72], [800, 4], [866, 36], [822, 138], [880, 190], [860, 300], [776, 292],
    [800, 372],
  ];
  const d = smooth(outline);
  const veins = [[[716, 380], [590, 282], [416, 210]], [[716, 380], [620, 220], [508, 60]], [[716, 380], [700, 190], [682, 2]], [[716, 380], [770, 220], [850, 66]], [[716, 380], [790, 290], [868, 240]], [[716, 380], [620, 356], [532, 356]]];
  return [
    stroke([[706, 374], [738, 420], [800, 446]], [24, 18], INK.olivo),
    ink(d, INK.verde),
    ink(smooth(outline.map(([x, y]) => [x * 0.95 + 26, y * 0.93 + 4])), INK.hoja),
    inside("breva-leaf", d, ink(veins.map((v) => brush(v, [16, 2])).join(""), INK.lima) + ink(dots(r, 120, [400, -20, 870, 380], [2, 4]), INK.verde)),
  ].join("");
}
