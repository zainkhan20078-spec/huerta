// Uva pasa: raisins still on their stalks, as Málaga sells them: shrunken,
// creased and almost black, with the bare stems showing between.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, place, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    const twigs = [
      [[676, 90], [580, 122], [494, 196], [432, 250]], [[688, 110], [762, 184], [790, 292]], [[668, 130], [640, 232], [546, 320], [502, 396]],
      [[674, 160], [700, 290], [668, 394], [688, 468]], [[656, 104], [560, 66], [470, 78]], [[682, 100], [770, 84], [836, 130]], [[660, 210], [600, 250], [566, 214]],
    ];
    const raisins = [
      [470, 90, 70], [838, 136, 20], [560, 210, 40], [432, 266, -20], [500, 188, 34], [792, 296, 8], [730, 196, -38], [546, 322, 52], [498, 404, -14],
      [700, 292, 26], [668, 396, -30], [690, 476, 10], [610, 276, 64], [760, 380, -46], [590, 418, 24],
    ];
    return [
      ink(brush([[840, -30], [740, 40], [676, 96], [668, 170]], [34, 14]), INK.cuero),
      ink(twigs.map((t) => brush(t, [14, 6])).join(""), INK.cuero),
      ink(brush([[834, -36], [736, 30], [672, 84]], [9, 4]), INK.canela),
      ...raisins.map(([x, y, rot], i) => raisin(r, i, [x, y], rot)),
    ].join("");
  },
};

export default art;

const SKIN = [[0, -54], [26, -46], [42, -20], [34, 4], [46, 26], [24, 50], [-4, 58], [-30, 46], [-38, 22], [-48, -2], [-34, -26], [-26, -48]];

function raisin(r, i, at, rot) {
  const P = (pts) => place(pts, at, rot, 1.06);
  const skin = SKIN.map(([x, y]) => [x * (0.84 + r() * 0.3), y * (0.88 + r() * 0.24)]);
  const body = smooth(P(skin), { k: 0.2 });
  // fine creases running mostly from stalk to tip, never crossing into a pattern
  let creases = "";
  for (let k = 0; k < 5; k++) {
    const x = -30 + k * 15 + (r() - 0.5) * 9;
    const y = -38 + r() * 30;
    creases += brush(P([[x, y], [x + (r() - 0.5) * 22, y + 20 + r() * 10], [x + (r() - 0.5) * 14, y + 38 + r() * 26]]), (t) => 6.5 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.06)), 16);
  }
  return [
    ink(smooth(P(skin.map(([x, y]) => [x + 8, y + 13]))), INK.key, 'opacity="0.24"'),
    ink(body, INK.vino),
    inside(
      `raisin${i}`,
      body,
      ink(creases, INK.key) + ink(brush(P([[-26, -22], [-12, -38], [8, -44]]), (t) => 11 * Math.sin(Math.PI * t), 16) + brush(P([[14, 6], [24, 22], [12, 38]]), (t) => 7 * Math.sin(Math.PI * t), 16), INK.violeta) + ink(dots(r, 12, [at[0] - 40, at[1] - 50, at[0] + 40, at[1] + 50], [1.6, 2.8]), INK.lila),
    ),
    ink(smooth(P([[-7, -58], [7, -58], [5, -46], [-5, -46]])), INK.canela),
  ].join("");
}
