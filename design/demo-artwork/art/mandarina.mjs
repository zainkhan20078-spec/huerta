// Mandarina Clemenules: flattened and loose-skinned, and shown mostly peeled,
// because a fruit opening into crescent segments is what no orange picture has.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, place, smooth, star } from "../lib/shapes.mjs";

const BODY = [
  [-4, -108], [62, -142], [140, -122], [184, -56], [186, 26], [146, 98], [70, 136], [-30, 138],
  [-118, 112], [-176, 46], [-182, -36], [-140, -108], [-66, -142],
];

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [whole(r, [404, 164], 0.68), peeled(r, 624, 300, 1.22)].join("");
  },
};

export default art;

/** The uncut fruit behind: dimpled at the stalk, with its leaf. */
function whole(r, at, k) {
  const P = (pts) => place(pts, at, -5, k);
  const local = (x, y) => P([[x, y]])[0];
  const body = smooth(P(BODY));
  const top = local(-12, -92);
  const creases = [0.25, 0.9, 1.57, 2.24, 2.9]
    .map((a) => brush([top, [top[0] + Math.cos(a) * 34 * k, top[1] + Math.sin(a) * 22 * k], [top[0] + Math.cos(a) * 62 * k, top[1] + Math.sin(a) * 44 * k]], [8 * k, 1], 16))
    .join("");

  return [
    foliage([[top[0], top[1] - 2], [470, 30], [560, 2], [672, 52]], pointed(60), { side: -1, width: 4.5 }),
    ink(body, INK.teja),
    inside(
      "mandarin",
      body,
      ink(smooth(P(BODY.map(([x, y]) => [x * 0.93 - 20, y * 0.92 - 16]))), INK.naranja) +
        ink(dots(r, 200, [at[0] - 140, at[1] - 100, at[0] + 140, at[1] + 100], [2.2, 4.4], (x, y) => Math.max(0, (x - at[0]) / 140 + (y - at[1]) / 120 - 0.05)), INK.teja) +
        ink(glint(r, at[0], at[1], 184 * k, 132 * k, { count: 36, size: 3.6 }), INK.cream) +
        ink(creases, INK.teja),
    ),
    ink(smooth(star(top[0], top[1], 5, 22 * k, 9 * k, -70, r)), INK.olivo),
    ink(brush([top, [top[0] + 6, top[1] - 16], [top[0] + 22, top[1] - 26]], [11, 8]), INK.cuero),
  ].join("");
}

/**
 * Peeled, seen from the side: crescent segments meeting at the top, like the ribs
 * of a pumpkin, still sitting in the torn lower half of the skin.
 */
function peeled(r, cx, cy, k) {
  const at = (pts) => pts.map(([x, y, c]) => [cx + x * k, cy + y * k, c]);
  // one segment: it bulges out to `belly` and both its ends draw back to the axis
  const segment = (id, belly, half) => {
    const lean = belly / 140;
    const shape = smooth(
      at([
        [lean * 12, -112], [belly * 0.62 + half * 0.6, -92], [belly + half, -22], [belly * 0.8 + half * 0.8, 58],
        [lean * 40 + 6, 112], [belly * 0.8 - half * 0.8, 58], [belly - half, -22], [belly * 0.62 - half * 0.6, -92],
      ]),
    );
    const edge = belly < 0 ? -1 : 1;
    return [
      ink(shape, INK.teja),
      inside(
        `gajo-${id}`,
        shape,
        ink(smooth(at(oval(belly - edge * 9, -14, half * 0.98, 124, { count: 12, r }))), INK.naranja) +
          ink(brush(at([[belly * 0.55 - half * 0.34, -80], [belly - half * 0.5, -20], [belly * 0.72 - half * 0.3, 40]]), (t) => 17 * Math.sin(Math.PI * t), 24), INK.oro) +
          // pith threads left on the segment
          ink(brush(at([[belly * 0.3, -100], [belly * 0.94 + half * 0.14, -40], [belly + half * 0.02, 14], [belly * 0.7, 72]]), [10, 2], 32), INK.cream) +
          ink(brush(at([[belly * 0.96 + half * 0.1, -32], [belly + half * 0.46, -12], [belly + half * 0.52, 20]]), [6, 1], 12), INK.cream),
      ),
    ].join("");
  };

  // The skin falls away in petals, pale side up. Each is [outline, inner face]:
  // the ones behind show only above the fruit, the ones in front lie at its foot.
  const petal = (outer, face) => ink(smooth(at(outer)), INK.teja) + ink(smooth(at(face)), INK.cream);
  const behind = [
    petal([[-30, 60], [-104, 20], [-168, -40, 1], [-186, 24], [-150, 90], [-70, 116]], [[-48, 66], [-108, 30], [-154, -16], [-168, 30], [-136, 82], [-72, 102]]),
    petal([[30, 60], [112, 26], [186, -22, 1], [192, 42], [150, 98], [70, 116]], [[48, 66], [114, 36], [170, 0], [174, 44], [138, 88], [72, 102]]),
  ];
  const front = [
    petal([[-14, 104], [-90, 70], [-162, 70], [-234, 108, 1], [-176, 140], [-92, 158], [-20, 142]], [[-30, 108], [-92, 84], [-158, 84], [-204, 108], [-158, 126], [-90, 142], [-32, 132]]),
    petal([[14, 104], [96, 74], [170, 66], [230, 90, 1], [190, 134], [102, 160], [22, 142]], [[30, 108], [98, 88], [164, 80], [200, 94], [170, 120], [100, 144], [34, 132]]),
  ];
  // the petal nearest us curls right over and shows its pitted outer skin
  const lip = smooth(at([[-76, 122], [-32, 100], [32, 96], [78, 114], [66, 156], [22, 192], [-52, 204, 1], [-74, 168]]));
  return [
    ...behind,
    segment("a", -112, 36),
    segment("b", 114, 36),
    segment("c", -60, 40),
    segment("d", 62, 40),
    segment("e", 0, 44),
    ...front,
    ink(lip, INK.teja),
    inside("lip", lip, ink(dots(r, 56, [cx - 92 * k, cy + 92 * k, cx + 84 * k, cy + 208 * k], [2.8, 5.4]), INK.ladrillo) + ink(brush(at([[-72, 126], [-20, 108], [30, 106], [74, 118]]), (t) => 17 * k * Math.sin(Math.PI * t), 24), INK.cream)),
  ].join("");
}
