// Caqui: the persimmon is known by its cap, four broad dry sepals spread like a cross
// over a glassy deep orange fruit. Beside it a half cut from stalk to tip shows the
// soft jelly and its flat brown seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, glint, leaf, oval, smooth, veins } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, pip, shrink, stroke, swell } from "../fruit-kit.mjs";

// broad shoulders, drawn down to a blunt point
const BODY = [
  [0, -138], [64, -152], [134, -136], [180, -84], [190, -8], [170, 72], [122, 132], [60, 168], [14, 182], [0, 190, 1],
  [-14, 182], [-60, 168], [-122, 132], [-170, 72], [-190, -8], [-180, -84], [-134, -136], [-64, -152],
];

const art = {
  ground: INK.indigo,
  draw(r) {
    const at = [530, 238];
    return [
      // one leaf turned red, and the twig the fruit was cut with
      autumn([[446, 92], [398, 40], [334, 28], [268, 66]], 46),
      stroke([[858, -10], [748, 22], [640, 28], [446, 92]], [30, 13], INK.siena),
      fruit(r, "whole", at, -7, 1.04),
      cap(r, at[0] + 2, at[1] - 132, -7),
      stroke([[at[0] + 4, at[1] - 140], [at[0] + 16, at[1] - 186], [at[0] + 52, at[1] - 206]], [34, 24], INK.nogal),
      split(r, [678, 466], 17, 0.74),
    ].join("");
  },
};

export default art;

function autumn(midrib, width) {
  const half = (t) => width * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.8))), 0.8);
  const blade = leaf(midrib, half, { wave: 3, waves: 3 });
  return ink(blade.d, INK.cuero) + ink(blade.halfD(1), INK.ladrillo) + ink(brush(midrib, [9, 2]), INK.paja) + ink(veins(blade, half, { count: 4, width: 6, angle: 46, reach: 0.66 }), INK.paja, 'opacity="0.75"');
}

function fruit(r, id, at, rot, scale) {
  const P = frame(at, rot, scale);
  return mould(`caqui-${id}`, BODY, { at, rot, scale, shade: INK.ladrillo, lit: INK.teja, f: 0.93, dx: -18, dy: -13 }, [
    // the orange glow of a fruit ripe nearly to clearness
    ink(P.d(oval(-34, -14, 124, 138, { count: 14, jitter: 0.03, r })), INK.naranja),
    // the four faint seams that run down from the cap
    ink([[[-20, -134], [-96, -40], [-92, 70], [-32, 168]], [[22, -134], [100, -44], [98, 66], [34, 166]]].map((s) => swell(P(s), 9)).join(""), INK.teja),
    ink(glint(r, at[0], at[1], 186 * scale, 170 * scale, { from: 160, to: 236, at: 0.74, count: 64, size: 5.6, rot }), INK.paja),
  ].join(""));
}

/**
 * The persimmon's cap, seen a little from above: four broad dry lobes, each rounded
 * and then drawn to a point that lifts and browns. No veins, or they read as leaves.
 */
function cap(r, cx, cy, turn, k = 1) {
  const lobe = (deg, length, width, fill, shade) => {
    const a = ((deg + turn) * Math.PI) / 180;
    // lengths along the lobe and across it, foreshortened front to back
    const at = (u, v, corner) => [cx + (Math.cos(a) * u - Math.sin(a) * v) * k, cy + (Math.sin(a) * u + Math.cos(a) * v) * 0.68 * k, corner];
    const outline = [at(0, -26), at(length * 0.4, -width), at(length * 0.8, -width * 0.8), at(length * 1.08, 0, 1), at(length * 0.8, width * 0.8), at(length * 0.4, width), at(0, 26)];
    const half = [at(0, 0), at(length * 0.5, 0), at(length * 1.04, 0, 1), at(length * 0.8, width * 0.8), at(length * 0.4, width), at(0, 26)];
    return [
      ink(smooth(outline), fill),
      ink(smooth(half), shade),
      ink(smooth([at(length * 0.82, -width * 0.34), at(length * 1.08, 0, 1), at(length * 0.82, width * 0.34), at(length * 0.9, 0)]), INK.cuero),
      stroke([at(14, 0), at(length * 0.42, 0), at(length * 0.72, 0)], [Math.max(5, 9 * k), 2], INK.pera),
    ].join("");
  };
  return [
    lobe(-146, 126, 58, INK.olivo, INK.aceite),
    lobe(-36, 126, 58, INK.aceite, INK.olivo),
    lobe(150, 156, 68, INK.olivo, INK.aceite),
    lobe(34, 156, 68, INK.olivo, INK.aceite),
    ink(disc(r, cx, cy, 44 * k, 29 * k, { jitter: 0.1 }), INK.cuero),
    ink(disc(r, cx + 3 * k, cy - 2 * k, 26 * k, 17 * k, { jitter: 0.1 }), INK.canela),
  ].join("");
}

/** Cut from stalk to tip: clear soft flesh in lobes round flat brown seeds. */
function split(r, at, rot, scale) {
  const P = frame(at, rot, scale);
  const face = P.d(shrink(BODY, 0.89, 0.9));
  const lobe = (dir) => smooth(P([[dir * 12, -96], [dir * 88, -86], [dir * 130, -18], [dir * 100, 72], [dir * 24, 138], [dir * 38, 52], [dir * 18, -22]]));
  return [
    drop(BODY, at, rot, scale, INK.ladrillo, 13, 19),
    ink(P.d(BODY), INK.teja),
    ink(face, INK.oro),
    inside("caqui-split", face, ink(lobe(1) + lobe(-1), INK.naranja) + ink(swell(P([[0, -122], [-4, -10], [0, 158]]), 16), INK.paja)),
    ink(pip(...P.point(-58, -20), 78 * scale, 40 * scale, rot - 20) + pip(...P.point(58, -18), 78 * scale, 40 * scale, rot + 20) + pip(...P.point(-42, 68), 64 * scale, 33 * scale, rot - 34) + pip(...P.point(42, 66), 64 * scale, 33 * scale, rot + 34), INK.nogal),
    cap(r, ...P.point(0, -130), rot, 0.6),
    stroke(P([[0, -136], [4, -166], [20, -184]]), [19, 13], INK.nogal),
  ].join("");
}
