// Caqui, the soft astringent persimmon: pointed like a heart, glassy deep orange, hung
// from a winter branch with its last leaves. One is split to show the jelly. The firm
// squat Caqui Persimon is a different picture altogether.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, glint, leaf, smooth, veins } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, pip, shrink, stroke } from "../fruit-kit.mjs";

const BODY = [
  [0, -106], [54, -116], [102, -88], [122, -30], [110, 36], [78, 96], [36, 136], [0, 158, 1], [-36, 136], [-78, 96],
  [-110, 36], [-122, -30], [-102, -88], [-54, -116],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    return [
      // the branch, bare and crooked
      stroke([[856, 20], [752, 62], [660, 54], [560, 76], [468, 50], [400, -10]], [36, 12], INK.siena),
      stroke([[752, 60], [722, 18], [728, -24]], [18, 8], INK.siena),
      stroke([[560, 74], [548, 28], [516, -6]], [13, 6], INK.siena),
      autumn([[700, 58], [764, 108], [820, 120], [866, 94]], 40, INK.ocre, INK.cuero),
      autumn([[482, 54], [446, 104], [390, 120], [336, 100]], 38, INK.teja, INK.ladrillo),
      stroke([[596, 68], [590, 92], [592, 118]], [20, 15], INK.nogal),
      stroke([[732, 62], [748, 84], [756, 104]], [18, 14], INK.nogal),
      persimmon(r, "a", [578, 234], 7, 1.12),
      persimmon(r, "b", [762, 208], -10, 0.94),
      split(r, [682, 462], 24, 0.92),
    ].join("");
  },
};

export default art;

function autumn(midrib, width, fill, shade) {
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.82))), 0.8);
  const blade = leaf(midrib, half, { wave: 3, waves: 3 });
  return ink(blade.d, fill) + ink(blade.halfD(1), shade) + ink(brush(midrib, [8, 2]), INK.paja) + ink(veins(blade, half, { count: 4, width: 5, angle: 46, reach: 0.66 }), INK.paja, 'opacity="0.75"');
}

/** Four papery sepals lying flat on the shoulders. */
function calyx(r, P, scale) {
  const sepals = [
    [[0, -106], [-44, -126], [-92, -116], [-118, -82]],
    [[0, -106], [44, -128], [94, -118], [122, -80]],
    [[0, -106], [-22, -82], [-44, -62], [-54, -34]],
    [[0, -106], [22, -82], [46, -62], [58, -36]],
  ];
  const width = (t) => 56 * scale * Math.pow(Math.max(0, Math.sin(Math.PI * (0.16 + t * 0.84))), 0.8) + 2;
  return [
    ...sepals.map((s) => stroke(P(s), width, INK.aceite)),
    ...sepals.map((s) => stroke(P(s), [7 * scale, 2], INK.oliva)),
    ink(disc(r, ...P.point(0, -108), 22 * scale, 15 * scale), INK.cuero),
  ].join("");
}

function persimmon(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  return [
    mould(`caqui-${id}`, BODY, { at, rot, scale, shade: INK.carmin, lit: INK.teja, f: 0.92, dx: -17, dy: -12 }, [
      // the glow of a fruit ripe to the point of being clear
      ink(P.d([[-30, -86], [20, -40], [16, 40], [-22, 92], [-66, 50], [-90, -20], [-78, -66]]), INK.naranja),
      ink(glint(r, at[0], at[1], 122 * scale, 132 * scale, { from: 168, to: 248, at: 0.76, count: 46, size: 5.4, rot }), INK.paja),
      ink(disc(r, ...P.point(-58, -46), 9 * scale, 17 * scale, { rot: rot + 34 }), INK.paper),
    ].join("")),
    calyx(r, P, scale),
    ink(disc(r, ...P.point(0, 154), 5.5), INK.nogal),
  ].join("");
}

/** Cut from stalk to tip: translucent flesh in soft lobes round a few brown seeds. */
function split(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const face = P.d(shrink(BODY, 0.88, 0.9));
  const lobe = (dir) => smooth(P([[dir * 8, -70], [dir * 56, -56], [dir * 76, -4], [dir * 58, 58], [dir * 14, 104], [dir * 24, 40], [dir * 12, -10]]));
  return [
    drop(BODY, at, rot, scale, INK.carmin, 12, 18),
    ink(P.d(BODY), INK.rojo),
    ink(face, INK.naranja),
    inside("caqui-split", face, ink(lobe(1) + lobe(-1), INK.teja) + stroke(P([[0, -92], [-3, 0], [0, 128]]), [13, 4], INK.paja)),
    ink(pip(...P.point(-40, -8), 46 * scale, 25 * scale, rot - 16) + pip(...P.point(40, -6), 46 * scale, 25 * scale, rot + 16) + pip(...P.point(-30, 46), 38 * scale, 21 * scale, rot - 28), INK.nogal),
    calyx(r, P, scale * 0.9),
  ].join("");
}
