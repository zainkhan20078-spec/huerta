// Membrillo: a big, lumpy, hard yellow quince still furred with grey down, deeply
// puckered round a leafy eye. A wedge shows the dry cream flesh.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, oval } from "../lib/shapes.mjs";
import { drop, frame, mould, pip, stroke, swell } from "../fruit-kit.mjs";

// broad and knobbed, drawn up into a short thick shoulder at the stalk
const BODY = [
  [-22, -196], [26, -202], [58, -170], [108, -160], [170, -112], [188, -42], [210, 20], [190, 96], [136, 150], [86, 160],
  [46, 182], [-4, 162], [-56, 184], [-124, 156], [-176, 98], [-202, 18], [-178, -52], [-162, -118], [-104, -156],
  [-58, -166],
];

const art = {
  ground: INK.violeta,
  draw(r) {
    const leaf = (midrib, width, side) => foliage(midrib, pointed(width, 0.7), { side, width: 6, fill: INK.olivo, shade: INK.verde, vein: INK.salvia });
    return [
      leaf([[556, 58], [470, -2], [372, 6], [290, 84]], 70, -1),
      leaf([[588, 56], [660, -12], [756, -34], [868, -6]], 62, 1),
      leaf([[596, 66], [712, 58], [800, 122], [846, 228]], 66, 1),
      quince(r, [544, 248], -12),
      stroke([[540, 72], [546, 40], [574, 12]], [30, 22], INK.nogal),
      wedge(r, [686, 466], -26),
    ].join("");
  },
};

export default art;

function quince(r, at, rot) {
  const P = frame(at, rot, 1.0);
  const box = [at[0] - 220, at[1] - 220, at[0] + 220, at[1] + 200];
  const [fx, fy] = P.point(-70, -90);
  return [
    mould("membrillo", BODY, { at, rot, shade: INK.ocre, lit: INK.limon, f: 0.92, dx: -16, dy: -14 }, [
      // the deep ribs running down to the eye
      ink(swell(P([[-60, -168], [-112, -60], [-108, 60], [-58, 176]]), 20), INK.oro),
      ink(swell(P([[46, -172], [98, -76], [104, 40], [48, 176]]), 22), INK.oro),
      ink(swell(P([[64, -160], [118, -70], [124, 40], [74, 160]]), 7), INK.paja),
      ink(dots(r, 110, box, [1.8, 3.4]), INK.ocre),
      // down: a pale grey fur, rubbed away where it has been handled
      ink(dots(r, 420, box, [1.6, 3.2], (x, y) => Math.pow(Math.max(0, 1 - Math.hypot(x - fx, y - fy) / 180), 0.7)), INK.brote),
      ink(dots(r, 340, box, [1.6, 3], (x, y) => Math.max(0, 1 - Math.hypot(x - fx, y - fy) / 130) + Math.max(0, 1 - Math.hypot(x - at[0] + 110, y - at[1] - 70) / 120)), INK.cream),
      ink(dots(r, 110, box, [1.5, 2.6], (x, y) => Math.max(0, 1 - Math.hypot(x - fx, y - fy) / 150)), INK.salvia),
      ink(dots(r, 160, box, [1.5, 2.6]), INK.paja),
      // the eye, sunk, with its ragged sepals
      ink(P.d(oval(-6, 150, 42, 22, { count: 11, jitter: 0.16, r })), INK.ocre),
    ].join("")),
    ...[[[-8, 150], [-46, 164], [-62, 190]], [[-6, 152], [-10, 182], [4, 208]], [[-2, 150], [30, 168], [52, 188]], [[-4, 148], [26, 146], [50, 152]]].map((s) => stroke(P(s), [18, 3], INK.siena)),
  ].join("");
}

function wedge(r, at, rot) {
  const P = frame(at, rot, 1.0);
  const skin = [[-148, -24, 1], [-108, 44], [-40, 86], [40, 88], [110, 46], [148, -24, 1], [70, -42], [0, -48], [-70, -42]];
  const flesh = skin.map(([x, y, c]) => [x * 0.91, y * 0.82 - 8, c]);
  return [
    drop(skin, at, rot, 1.0, INK.ciruela, 12, 18),
    ink(P.d(skin), INK.oro),
    ink(P.d(flesh), INK.cream),
    ink(dots(r, 46, [at[0] - 130, at[1] - 40, at[0] + 130, at[1] + 70], [1.8, 3]), INK.arcilla),
    // the gritty core with its packed pips
    ink(P.d([[-70, -36, 1], [-44, 8], [0, 26], [44, 8], [70, -36, 1], [0, -40]]), INK.paja),
    ink([-34, -12, 12, 36].map((x, i) => pip(...P.point(x, -16 + (i % 2) * 8), 30, 14, rot + (i - 1.5) * 22)).join(""), INK.siena),
  ].join("");
}
