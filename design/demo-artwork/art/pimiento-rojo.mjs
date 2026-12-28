// Pimiento Rojo California: blocky, four-lobed, with a thick crooked stalk; a cut
// ring shows the ribs and the flat seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, glint, oval, place, smooth } from "../lib/shapes.mjs";

const BODY = [
  [-6, -122, 1], [44, -152], [112, -150], [164, -112], [184, -48], [180, 40], [164, 118], [130, 176], [88, 190],
  [58, 164, 1], [28, 196], [-22, 204], [-52, 170, 1], [-84, 192], [-128, 178], [-158, 122], [-178, 40],
  [-182, -48], [-160, -114], [-108, -150], [-46, -154],
];

const art = {
  ground: INK.turquesa,
  draw(r) {
    const at = [496, 224];
    const P = (pts) => place(pts, at, -7);
    const body = smooth(P(BODY));
    const lobe = (pts) => smooth(P(pts));
    const fold = (pts, w) => brush(P(pts), (t) => w * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.07)), 30);

    return [
      ink(body, INK.granate),
      inside(
        "pepper",
        body,
        // each lobe is its own flat plate, parted by a deep fold
        ink(lobe([[-44, -148], [-118, -138], [-158, -80], [-166, 20], [-146, 120], [-106, 170], [-72, 150], [-80, 60], [-70, -40], [-40, -112]]), INK.rojo) +
          ink(lobe([[-26, -116], [-58, -40], [-64, 60], [-46, 158], [-6, 186], [34, 160], [52, 60], [46, -46], [18, -112]]), INK.rojo) +
          ink(lobe([[46, -140], [116, -136], [152, -76], [156, 20], [136, 110], [100, 166], [68, 150], [74, 50], [62, -52], [30, -116]]), INK.carmin) +
          ink(fold([[-10, -112], [-70, -52], [-78, 50], [-52, 164]], 20) + fold([[4, -112], [62, -44], [72, 56], [58, 166]], 24), INK.granate) +
          ink(glint(r, 496, 224, 178, 176, { from: 158, to: 242, at: 0.78, band: 0.08, count: 64 }), INK.rosa),
      ),
      stalk(P),
      ring(r, 664, 444),
    ].join("");
  },
};

export default art;

function stalk(P) {
  const cap = smooth(P([[-64, -128], [-40, -150], [-10, -142], [4, -156], [30, -144], [54, -148], [62, -128], [36, -112], [4, -120], [-22, -106], [-40, -124]]));
  return [
    ink(cap, INK.bosque),
    ink(brush(P([[-4, -130], [-8, -182], [12, -224], [50, -244]]), [46, 30]), INK.verde),
    ink(brush(P([[-10, -134], [-16, -180], [4, -220], [42, -242]]), [13, 8]), INK.lima),
    ink(smooth(P(oval(54, -246, 13, 18, { count: 7, rot: 30 }))), INK.brote),
  ].join("");
}

/** A slice across the pepper: a lobed wall, three ribs and seeds clinging to them. */
function ring(r, cx, cy) {
  const shape = (f, dx = 0, dy = 0) => {
    const pts = [];
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      // three soft lobes round the ring
      const rad = 152 * (1 + 0.085 * Math.cos(3 * a - 1.2)) * f;
      pts.push([cx + dx + Math.cos(a) * rad, cy + dy + Math.sin(a) * rad * 0.9]);
    }
    return smooth(pts);
  };
  let ribs = "";
  let seeds = "";
  for (let i = 0; i < 3; i++) {
    const a = 0.4 + 1.047 + (i * Math.PI * 2) / 3;
    const out = [cx + Math.cos(a) * 112, cy + Math.sin(a) * 100];
    const mid = [cx + Math.cos(a) * 66, cy + Math.sin(a) * 60];
    ribs += brush([out, mid, [cx + Math.cos(a + 0.2) * 18, cy + Math.sin(a + 0.2) * 16]], [46, 17]);
    for (let k = 0; k < 9; k++) {
      const s = a + (k - 4) * 0.12;
      const d = 34 + (k % 3) * 14 + r() * 8;
      seeds += smooth(oval(cx + Math.cos(s) * d, cy + Math.sin(s) * d * 0.9, 9.5, 8, { count: 7, r }));
    }
  }
  return [
    ink(shape(1, 12, 22), INK.granate),
    ink(shape(1), INK.rojo),
    ink(shape(0.88), INK.coral),
    ink(shape(0.72), INK.granate),
    ink(ribs, INK.coral),
    ink(seeds, INK.cream),
  ].join("");
}
