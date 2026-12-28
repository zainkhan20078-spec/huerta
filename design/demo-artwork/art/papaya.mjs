// Papaya: long and heavy, green turning gold. Split lengthwise it is salmon orange round
// a trough packed with black peppercorn seeds.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, drop, frame, mould, packed, shrink, stroke } from "../lib/fruit.mjs";

// stalk end up: narrow neck, full belly
const BODY = [
  [0, -262], [34, -252], [58, -214], [72, -150], [100, -82], [128, 6], [132, 100], [108, 180], [60, 232], [0, 248],
  [-60, 232], [-108, 180], [-132, 100], [-128, 6], [-100, -82], [-72, -150], [-58, -214], [-34, -252],
];

const art = {
  ground: INK.lavanda,
  draw(r) {
    return [whole(r, [640, 170], -62), split(r, [592, 388], -66)].join("");
  },
};

export default art;

function whole(r, at, rot) {
  const P = frame(at, rot, 0.98);
  const box = [at[0] - 270, at[1] - 210, at[0] + 270, at[1] + 210];
  return [
    mould("papaya", BODY, { at, rot, scale: 0.98, shade: INK.verde, lit: INK.oliva, f: 0.93 }, [
      ink(P.d(oval(-20, 90, 96, 130, { count: 15, jitter: 0.2, r })), INK.oro),
      ink(P.d(oval(-34, 120, 54, 80, { count: 13, jitter: 0.3, r })), INK.naranja),
      ink(P.d(oval(50, -90, 40, 100, { count: 13, jitter: 0.34, r })), INK.hoja),
      ink(dots(r, 280, box, [2, 4.2]), INK.pera),
      ink(dots(r, 120, box, [1.8, 3.2]), INK.verde),
      ink(glint(r, at[0], at[1], 210, 118, { from: 196, to: 262, at: 0.74, count: 46 }), INK.paja),
    ].join("")),
    stroke(P([[0, -256], [2, -280], [16, -292]]), [24, 17], INK.olivo),
  ].join("");
}

function split(r, at, rot) {
  const P = frame(at, rot, 0.96);
  const flesh = P.d(shrink(BODY, 0.9, 0.94));
  const trough = [[0, -116], [30, -84], [50, -20], [62, 60], [56, 132], [30, 174], [0, 184], [-30, 174], [-56, 132], [-62, 60], [-50, -20], [-30, -84]];
  const keep = (x, y) => (x / 56) ** 2 + ((y - 44) / 140) ** 2 < 1;
  const seeds = packed(r, keep, [-56, -96, 56, 184], 22)
    .map(([x, y]) => {
      const [px, py] = P.point(x, y + 4);
      return ink(disc(r, px, py, 11.5, 10.5), INK.key) + ink(disc(r, px - 3.5, py - 3.5, 3.2), INK.lila);
    })
    .join("");

  return [
    drop(BODY, at, rot, 0.96, INK.siena, 13, 20),
    ink(P.d(BODY), INK.oliva),
    ink(P.d(shrink(BODY, 0.955, 0.975)), INK.pera),
    ink(flesh, INK.naranja),
    inside("papaya-flesh", flesh, ink(P.d(shrink(BODY, 0.72, 0.8).map(([x, y]) => [x, y + 16])), INK.coral) + ink(dots(r, 90, [at[0] - 260, at[1] - 200, at[0] + 260, at[1] + 200], [1.8, 3]), INK.oro)),
    ink(P.d(trough), INK.teja),
    ink(P.d(trough.map(([x, y]) => [x * 0.86, y * 0.93 + 2])), INK.ladrillo),
    seeds,
    ink(smooth([P.point(0, -236), P.point(9, -190), P.point(0, -150), P.point(-9, -190)]), INK.paja),
    stroke(P([[0, -258], [2, -280], [14, -290]]), [22, 16], INK.olivo),
  ].join("");
}
