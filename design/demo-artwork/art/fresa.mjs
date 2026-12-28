// Fresa: heart-shaped, studded with seeds, under a ragged green calyx; one half
// shows the white core.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, glint, oval, place, smooth } from "../lib/shapes.mjs";

// around the middle of the berry, tip pointing down
const BODY = [
  [0, -112], [58, -134], [122, -112], [146, -52], [128, 26], [86, 100], [40, 156], [8, 178, 1], [-30, 162],
  [-80, 108], [-126, 38], [-148, -42], [-124, -110], [-60, -136],
];

const art = {
  ground: INK.salvia,
  draw(r) {
    return [
      berry(r, "back", [700, 190], 34, 0.86, INK.carmin, INK.granate),
      berry(r, "front", [478, 232], -20, 1.14, INK.rojo, INK.granate),
      half(r, [672, 438], -14, 0.98),
    ].join("");
  },
};

export default art;

function calyx(P, scale) {
  const sepals = [
    [[0, -108], [-56, -130], [-104, -116], [-132, -76]],
    [[0, -108], [-46, -156], [-92, -168], [-122, -192]],
    [[0, -108], [-10, -150], [-34, -184], [-30, -214]],
    [[0, -108], [34, -156], [72, -172], [84, -208]],
    [[0, -108], [62, -130], [108, -122], [142, -144]],
    [[0, -108], [48, -100], [86, -76], [98, -40]],
    [[0, -108], [-28, -82], [-40, -50], [-30, -26]],
  ];
  const width = (t) => 40 * scale * Math.pow(Math.max(0, Math.sin(Math.PI * (0.22 + t * 0.78))), 1.2) + 1.5;
  return [
    ink(sepals.map((s) => brush(P(s), width)).join(""), INK.verde),
    ink(sepals.map((s) => brush(P(s), [6 * scale, 1])).join(""), INK.lima),
    ink(brush(P([[0, -108], [4, -150], [26, -184]]), [19 * scale, 14 * scale]), INK.hoja),
  ].join("");
}

/** Seeds sit in small hollows, in staggered rows that follow the curve of the fruit. */
function seeds(r, P, scale) {
  let pits = "";
  let pips = "";
  for (let row = 0; row < 7; row++) {
    const y = -84 + row * 40;
    const reach = 132 * Math.sqrt(Math.max(0.08, 1 - ((y - 4) / 178) ** 2));
    const count = Math.max(2, Math.round(reach / 26));
    for (let i = 0; i <= count; i++) {
      const u = (i + (row % 2) * 0.5) / (count + 0.5);
      const x = -reach * 0.92 + u * reach * 1.84 + (r() - 0.5) * 6;
      const sag = Math.cos((x / reach) * 1.35) * 14;
      const [[px, py]] = P([[x, y + sag - 8]]);
      const tilt = (x / reach) * -28;
      pits += smooth(oval(px, py + 2, 10 * scale, 12.5 * scale, { count: 7, rot: tilt, r }));
      pips += smooth(oval(px - 1.5, py, 5.2 * scale, 8 * scale, { count: 6, rot: tilt, r }));
    }
  }
  return ink(pits, INK.granate) + ink(pips, INK.paja);
}

function berry(r, id, at, rot, scale, skin, shade) {
  const P = (pts) => place(pts, at, rot, scale);
  const body = smooth(P(BODY));
  return [
    ink(body, shade),
    inside(
      `berry-${id}`,
      body,
      ink(smooth(P(BODY.map(([x, y, c]) => [x * 0.92 - 18, y * 0.93 - 12, c]))), skin) +
        ink(glint(r, at[0], at[1], 146 * scale, 160 * scale, { from: 162, to: 244, at: 0.8, band: 0.08, count: 44, size: 4, rot }), INK.rosa) +
        seeds(r, P, scale),
    ),
    calyx(P, scale),
  ].join("");
}

function half(r, at, rot, scale) {
  const P = (pts, f = 1) => place(pts.map(([x, y, c]) => [x * f, y * f + (1 - f) * 8, c]), at, rot, scale);
  let fibres = "";
  for (let i = 0; i < 13; i++) {
    const y = -74 + i * 15;
    const side = i % 2 ? 1 : -1;
    fibres += brush(P([[side * 10, y + 14], [side * 42, y - 2], [side * (78 - Math.abs(y - 10) * 0.22), y - 14]]), [8, 1.5], 12);
  }
  return [
    ink(smooth(place(BODY, [at[0] + 14, at[1] + 18], rot, scale)), INK.granate),
    ink(smooth(P(BODY)), INK.rojo),
    ink(smooth(P(BODY, 0.86)), INK.coral),
    ink(smooth(P(BODY, 0.66)), INK.rosa),
    ink(fibres, INK.paper),
    ink(smooth(P([[0, -88, 1], [30, -44], [26, 22], [6, 96], [0, 112, 1], [-8, 92], [-28, 20], [-30, -44]])), INK.paper),
    ink(smooth(P([[0, -52, 1], [11, -20], [6, 42], [0, 62, 1], [-7, 40], [-12, -20]])), INK.rosa),
    calyx(P, scale * 0.92),
  ].join("");
}
