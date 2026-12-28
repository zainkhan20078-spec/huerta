// Mango: lopsided, smooth, flushed red over green and gold. Beside it a cheek scored and
// turned inside out into cubes, which no other fruit does.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, glint, oval, poly, smooth } from "../lib/shapes.mjs";
import { frame, mould, stroke } from "../fruit-kit.mjs";

// fuller on one shoulder, with the little beak low on the other side
const BODY = [
  [-20, -168], [62, -176], [132, -132], [166, -52], [160, 40], [118, 112], [50, 156], [-24, 162], [-70, 138], [-92, 152, 1],
  [-112, 116], [-148, 54], [-152, -30], [-128, -108], [-80, -152],
];

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      foliage([[560, 66], [480, 8], [380, 4], [282, 68]], pointed(36, 0.9), { side: -1, width: 5, angle: 30 }),
      foliage([[566, 62], [648, 2], [746, -18], [858, 16]], pointed(38, 0.9), { side: 1, width: 5, angle: 30 }),
      whole(r, [558, 214], 22),
      stroke([[572, 62], [560, 36], [574, 10]], [18, 13], INK.nogal),
      cubes(r, 646, 436),
    ].join("");
  },
};

export default art;

function whole(r, at, rot) {
  const P = frame(at, rot, 1.04);
  const box = [at[0] - 180, at[1] - 190, at[0] + 190, at[1] + 190];
  const [cx, cy] = P.point(70, -76);
  return mould("mango", BODY, { at, rot, scale: 1.04, shade: INK.granate, lit: INK.naranja, f: 0.93, dx: -15, dy: -14 }, [
    // green at the foot, gold through the middle, red flushing in from the shoulder
    ink(P.d(oval(-86, 74, 104, 130, { count: 15, rot: 30, jitter: 0.08, r })), INK.oro),
    ink(dots(r, 620, box, [2.6, 5], (x, y) => {
      const [gx, gy] = P.point(-112, 116);
      return Math.pow(Math.max(0, 1 - Math.hypot(x - gx, y - gy) / 190), 0.9);
    }), INK.oliva),
    ink(P.d(oval(-128, 122, 52, 72, { count: 13, rot: 36, jitter: 0.1, r })), INK.oliva),
    ink(P.d(oval(78, -62, 124, 134, { count: 17, rot: -20, jitter: 0.07, r })), INK.rojo),
    ink(P.d(oval(104, -74, 70, 92, { count: 13, rot: -20, jitter: 0.1, r })), INK.carmin),
    ink(dots(r, 420, box, [2, 4.6], (x, y) => {
      const d = Math.hypot(x - cx, (y - cy) * 0.9) / 170;
      return d > 0.6 ? Math.pow(Math.max(0, 1.36 - d), 0.7) : 0;
    }), INK.rojo),
    // the pale pinpricks of a mango skin
    ink(dots(r, 130, box, [1.5, 2.8]), INK.paja),
    ink(glint(r, at[0], at[1], 160, 166, { from: 186, to: 262, at: 0.76, count: 62 }), INK.cream),
  ].join(""));
}

/** The scored cheek pushed up from below: a dome of cubes, leaning away from the middle. */
function cubes(r, cx, cy) {
  const skin = smooth(oval(cx + 4, cy + 30, 178, 122, { count: 14, jitter: 0.012, r }));
  const rim = smooth(oval(cx, cy + 12, 166, 110, { count: 14, jitter: 0.012, r }));
  const cells = [];
  for (let row = -2; row <= 2; row++) {
    for (let col = -3; col <= 3; col++) {
      const [u, v] = [(col + (row % 2) * 0.28) * 0.32, row * 0.4];
      if (u * u + v * v * 0.9 > 0.94) continue;
      cells.push([u, v]);
    }
  }
  // the far cubes first, so the near ones stand in front of them
  cells.sort((a, b) => a[1] - b[1] || Math.abs(b[0]) - Math.abs(a[0]));
  const blocks = cells.map(([u, v]) => {
    const dome = Math.sqrt(Math.max(0, 1 - u * u * 0.8 - v * v * 0.7));
    const base = [cx + u * 150, cy + 8 + v * 98];
    const top = [base[0] + u * 30 * dome, base[1] - 46 * dome + v * 12];
    const [w, h] = [25 * (0.8 + dome * 0.2), 20 * (0.8 + dome * 0.2)];
    const lean = u * 0.4;
    const face = [
      [top[0] - w + lean * h, top[1] - h], [top[0] + w + lean * h, top[1] - h + lean * 10],
      [top[0] + w - lean * h, top[1] + h + lean * 10], [top[0] - w - lean * h, top[1] + h],
    ];
    const under = [face[3], face[2], [base[0] + w * 0.8, base[1] + h], [base[0] - w * 0.8, base[1] + h]];
    const flank = u > 0 ? [face[1], face[2], [base[0] + w * 0.8, base[1] + h], [base[0] + w, base[1] - h * 0.5]] : [face[0], face[3], [base[0] - w * 0.8, base[1] + h], [base[0] - w, base[1] - h * 0.5]];
    return [
      ink(poly(flank), INK.teja),
      ink(poly(under), INK.naranja),
      ink(poly(face), INK.oro),
      ink(poly([face[0], face[1], [face[1][0] - 8, face[1][1] + 9], [face[0][0] + 7, face[0][1] + 10]]), INK.paja),
    ].join("");
  });
  return [ink(skin, INK.granate), ink(rim, INK.naranja), ink(smooth(oval(cx, cy + 10, 152, 98, { count: 14, r })), INK.teja), ...blocks].join("");
}
