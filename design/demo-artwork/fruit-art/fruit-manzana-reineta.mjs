// Manzana Reineta: squat, lop-sided and matte, its yellow-green skin crusted with
// cinnamon russet and pale corky specks. One is turned up to show the wide, rusty
// stalk hollow, which no smooth apple has.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, oval, smooth, star } from "../lib/shapes.mjs";
import { disc, frame, mould, stroke } from "../fruit-kit.mjs";

const BODY = [
  [0, -122], [72, -154], [152, -140], [208, -80], [226, 4], [202, 82], [144, 138], [70, 158], [18, 140], [-30, 158],
  [-104, 152], [-174, 114], [-218, 38], [-218, -46], [-180, -112], [-112, -148], [-44, -146],
];

const art = {
  ground: INK.cobalto,
  draw(r) {
    return [side(r, [512, 196], -7), fromAbove(r, 660, 440, 140)].join("");
  },
};

export default art;

/** Ragged islands of russet, each a blob with a fringe of dots. */
function russet(r, islands) {
  let patches = "";
  let fringe = "";
  for (const [x, y, rx, ry] of islands) {
    patches += smooth(oval(x, y, rx, ry, { count: 17, jitter: 0.34, r }));
    fringe += dots(r, Math.round((rx + ry) * 0.9), [x - rx * 1.6, y - ry * 1.6, x + rx * 1.6, y + ry * 1.6], [2, 4.6], (px, py) => Math.max(0, 1.5 - Math.hypot((px - x) / rx, (py - y) / ry)));
  }
  return ink(patches, INK.cuero) + ink(fringe, INK.cuero);
}

function side(r, at, rot) {
  const P = frame(at, rot);
  const box = [at[0] - 240, at[1] - 170, at[0] + 240, at[1] + 170];
  return [
    mould("reineta", BODY, { at, rot, shade: INK.nogal, lit: INK.pera, f: 0.93 }, [
      // russet spills down from the stalk in a ragged cap and nets the rest
      ink(smooth(star(at[0] - 2, at[1] - 126, 19, 150, 86, 4, r)), INK.canela),
      ink(smooth(star(at[0], at[1] - 138, 15, 106, 62, 16, r)), INK.cuero),
      russet(r, [[370, 262, 34, 46], [672, 262, 40, 30], [540, 340, 62, 20]]),
      ink(dots(r, 520, box, [1.8, 3.6], (x, y) => 0.25 + Math.max(0, 1 - Math.hypot(x - at[0], (y - at[1] + 120) * 1.3) / 230)), INK.canela),
      ink(dots(r, 260, box, [1.6, 3], (x, y) => 0.15 + Math.max(0, 1 - Math.hypot(x - at[0], (y - at[1] + 130) * 1.3) / 190)), INK.cuero),
      ink(dots(r, 150, box, [1.6, 2.6]), INK.siena),
      // corky specks, the rough "stars" of a russet skin
      ink(dots(r, 62, box, [2.8, 4.6]), INK.paja),
      // the stalk hollow
      ink(P.d([[-66, -150], [-24, -116], [30, -114], [72, -150], [22, -134], [-18, -136]]), INK.nogal),
      ink(P.d([[-4, -116], [32, -120], [62, -146], [40, -118], [8, -108]]), INK.canela),
    ].join("")),
    stroke(P([[2, -122], [6, -156], [20, -176]]), [22, 17], INK.nogal),
  ].join("");
}

/** Looking down into the stalk end: russet spilling out of the hollow in rays. */
function fromAbove(r, cx, cy, R) {
  const outline = oval(0, 0, R, R * 0.94, { count: 11, jitter: 0.04, r });
  const box = [cx - R, cy - R, cx + R, cy + R];
  return [
    ink(smooth(oval(cx + 12, cy + 18, R, R * 0.94, { count: 11, r })), INK.nogal),
    mould("reineta-top", outline, { at: [cx, cy], shade: INK.cuero, lit: INK.pera, f: 0.9 }, [
      ink(smooth(star(cx - 4, cy - 6, 11, R * 0.66, R * 0.4, 12, r)), INK.cuero),
      ink(dots(r, 280, box, [1.8, 3.4]), INK.canela),
      ink(dots(r, 90, box, [1.6, 2.8]), INK.siena),
      ink(dots(r, 36, box, [2.8, 4.4]), INK.paja),
    ].join("")),
    ink(smooth(star(cx - 6, cy - 8, 9, R * 0.33, R * 0.21, 30, r)), INK.siena),
    ink(disc(r, cx - 6, cy - 8, R * 0.17, R * 0.15), INK.nogal),
    ink(disc(r, cx + 2, cy, R * 0.11, R * 0.09), INK.canela),
    stroke([[cx - 8, cy - 8], [cx - 24, cy - 38], [cx - 50, cy - 54]], [20, 15], INK.nogal),
    ink(disc(r, cx - 50, cy - 54, 10, 9), INK.siena),
  ].join("");
}
