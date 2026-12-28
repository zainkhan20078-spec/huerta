// Pitahaya: hot pink-red with fat leafy scales that turn green at their tips; cut, it is
// white with a peppering of tiny black seeds. Nothing else in the shop looks like it.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth, spine } from "../lib/shapes.mjs";
import { frame, mould, shrink, stroke } from "../lib/fruit.mjs";

const BODY = [
  [0, -164], [54, -154], [104, -118], [136, -58], [142, 16], [124, 90], [82, 142], [30, 166], [-30, 166], [-82, 142],
  [-124, 90], [-142, 16], [-136, -58], [-104, -118], [-54, -154],
];

const art = {
  ground: INK.salvia,
  draw(r) {
    return [whole(r, [570, 224], 24), half(r, [712, 420], -18)].join("");
  },
};

export default art;

/** One scale: a broad foot on the skin, curling out to a narrow green tongue. */
function scale(line, width) {
  const body = brush(line, (t) => width * Math.pow(1 - t, 0.7) + 5, 40);
  const tip = spine(line, 40)
    .filter((p) => p.t >= 0.52)
    .map((p) => [p.x, p.y]);
  const thin = brush(line, (t) => width * 0.36 * (1 - t) + 2, 40);
  return ink(body, INK.carmin) + ink(thin, INK.coral) + ink(brush(tip, (t) => width * Math.pow(0.46 * (1 - t), 0.7) + 5, 20), INK.oliva) + ink(brush(tip.slice(Math.floor(tip.length / 3)), [width * 0.14, 3], 12), INK.lima);
}

function whole(r, at, rot) {
  const P = frame(at, rot, 1.04);
  const box = [at[0] - 180, at[1] - 190, at[0] + 180, at[1] + 190];
  const S = (line, width) => scale(P(line), width);
  return [
    // those that stand out round the edge go behind the body
    S([[60, -120], [140, -150], [186, -200], [178, -246]], 62),
    S([[-70, -118], [-146, -130], [-200, -166], [-204, -214]], 58),
    S([[108, -10], [176, -34], [212, -90], [204, -132]], 62),
    S([[-112, -6], [-176, -24], [-212, -68], [-214, -112]], 56),
    S([[96, 90], [164, 78], [200, 36], [198, -4]], 54),
    S([[-14, -138], [-6, -190], [26, -226], [20, -268]], 66),
    mould("pitahaya", BODY, { at, rot, scale: 1.04, shade: INK.granate, lit: INK.carmin, f: 0.92 }, [
      ink(P.d(oval(-44, -30, 78, 108, { count: 13, rot: 16, jitter: 0.12, r })), INK.coral, 'opacity="0.7"'),
      ink(dots(r, 110, box, [1.8, 3.4]), INK.rosa),
    ].join("")),
    // and those on the face of it, laid from the top down
    S([[-52, -96], [-66, -132], [-100, -162], [-104, -196]], 66),
    S([[46, -86], [66, -126], [100, -148], [106, -188]], 68),
    S([[-6, -34], [-26, -82], [-12, -114], [-30, -146]], 72),
    S([[-90, 14], [-112, -30], [-144, -46], [-156, -84]], 64),
    S([[80, 14], [110, -26], [144, -34], [160, -70]], 66),
    S([[30, 46], [42, -2], [28, -36], [48, -74]], 70),
    S([[-42, 70], [-66, 32], [-64, -8], [-90, -36]], 68),
    S([[64, 112], [96, 84], [124, 80], [140, 48]], 56),
    S([[6, 124], [2, 82], [20, 52], [6, 18]], 62),
    // the cut stalk at the foot
    stroke(P([[0, 156], [2, 170], [0, 182]]), [34, 22], INK.aceite),
  ].join("");
}

function half(r, at, rot) {
  const P = frame(at, rot, 0.94);
  const flesh = P.d(shrink(BODY, 0.83, 0.85));
  const box = [at[0] - 150, at[1] - 170, at[0] + 150, at[1] + 170];
  const S = (line, width) => scale(P(line), width);
  return [
    S([[118, 60], [170, 52], [196, 14], [190, -30]], 48),
    S([[126, -30], [170, -60], [178, -104], [158, -134]], 46),
    S([[60, 140], [116, 156], [162, 138], [180, 104]], 44),
    ink(smooth(frame([at[0] + 12, at[1] + 19], rot, 0.94)(BODY)), INK.umbria),
    ink(P.d(BODY), INK.carmin),
    ink(P.d(shrink(BODY, 0.9, 0.91)), INK.rosa),
    ink(flesh, INK.paper),
    inside("pitahaya-flesh", flesh, ink(P.d(shrink(BODY, 0.6, 0.66)), INK.cream) + ink(dots(r, 150, box, [3, 5]), INK.key)),
  ].join("");
}
