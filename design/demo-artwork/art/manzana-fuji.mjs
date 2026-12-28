// Manzana Fuji: big, broad and round, rose-red broken into upright stripes over a
// yellow-green ground. Its tell is the cut wheel, with the five-pointed core and the
// glassy "honey" patches a ripe Fuji shows round it.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, frame, mould, pip, polar, stripes, stroke } from "../lib/fruit.mjs";

const BODY = [
  [0, -150], [56, -184], [138, -174], [196, -114], [216, -18], [200, 76], [152, 144], [90, 180], [38, 184], [0, 170],
  [-42, 186], [-104, 176], [-164, 130], [-208, 52], [-216, -40], [-188, -122], [-132, -172], [-56, -184],
];

const art = {
  ground: INK.salvia,
  draw(r) {
    const at = [538, 212];
    const P = frame(at, -5);

    return [
      foliage([[548, 46], [616, 2], [716, 4], [800, 62]], pointed(60, 0.8), { side: 1, width: 5, teeth: 1.8, toothCount: 22 }),
      mould("fuji", BODY, { at, rot: -5, shade: INK.granate, lit: INK.coral, f: 0.93 }, [
        ink(P.d(oval(-108, -26, 96, 112, { count: 13, jitter: 0.16, r })), INK.oro, 'opacity="0.85"'),
        ink(P.d(oval(-128, -40, 56, 72, { count: 11, jitter: 0.22, r })), INK.pera, 'opacity="0.8"'),
        ink(stripes(r, P, { count: 30, rx: 208, top: -168, bottom: 182, width: [5, 15] }), INK.carmin),
        ink(stripes(r, P, { count: 13, rx: 190, top: -168, bottom: 182, width: [4, 10] }), INK.rojo),
        ink(dots(r, 130, [310, 30, 770, 420], [2, 3.8]), INK.paja),
        ink(glint(r, at[0], at[1], 208, 176, { from: 190, to: 262, at: 0.77 }), INK.paper),
        // the hollow the stalk grows from, its far wall catching the light
        ink(P.d([[-58, -186], [-20, -150], [28, -148], [66, -188], [20, -168], [-16, -170]]), INK.granate),
        ink(P.d([[-6, -152], [30, -156], [56, -182], [36, -156], [8, -146]]), INK.coral),
      ].join("")),
      stroke(P([[2, -156], [6, -196], [24, -230]]), [16, 11], INK.nogal),
      wheel(r, 668, 446, 140),
    ].join("");
  },
};

export default art;

/** A slice straight across: skin, flesh, the five-chambered star and its pips. */
function wheel(r, cx, cy, R) {
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.95, { count: 13, jitter: 0.012, r }));
  const at = polar(cx, cy, R, R * 0.95);
  let honey = "";
  let chambers = "";
  let seeds = "";
  let bundles = "";
  for (let i = 0; i < 5; i++) {
    const a = -90 + i * 72;
    honey += disc(r, ...at(a + 36, 0.46), R * 0.19, R * 0.14, { rot: a + 126, jitter: 0.36, count: 11 });
    chambers += smooth([[...at(a, 0.05), 1], at(a - 24, 0.22), at(a - 12, 0.37), [...at(a, 0.47), 1], at(a + 12, 0.37), at(a + 24, 0.22)]);
    seeds += pip(...at(a, 0.24), R * 0.2, R * 0.11, a - 90);
    bundles += disc(r, ...at(a, 0.6), 5.5) + disc(r, ...at(a + 36, 0.66), 4.5);
  }
  return [
    ink(ring(1, 13, 20), INK.granate),
    ink(ring(1), INK.rojo),
    ink(ring(0.92), INK.cream),
    ink(honey, INK.paja),
    ink(chambers, INK.arcilla),
    ink(seeds, INK.nogal),
    ink(bundles, INK.oliva),
    ink(disc(r, cx, cy, 10), INK.oliva),
  ].join("");
}
