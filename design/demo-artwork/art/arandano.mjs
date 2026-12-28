// Arándano: round blue berries under a pale bloom, each with the little crown of its
// blossom, spilling from a wooden scoop.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { dots, smooth, star } from "../lib/shapes.mjs";
import { disc, stroke } from "../lib/fruit.mjs";

const art = {
  ground: INK.salvia,
  draw(r) {
    return [
      foliage([[640, 96], [590, 34], [516, 18], [440, 52]], pointed(40, 0.85), { side: -1, width: 5, fill: INK.hoja, shade: INK.verde }),
      foliage([[650, 92], [690, 18], [752, -4], [832, 8]], pointed(38, 0.85), { side: 1, width: 5, fill: INK.hoja, shade: INK.verde }),
      stroke([[720, -20], [672, 46], [644, 96], [636, 150]], [15, 8], INK.siena),
      // berries still tumbling towards the scoop
      berry(r, "a", 620, 176, 62, [-4, -10]),
      berry(r, "b", 744, 148, 58, [20, 14]),
      berry(r, "c", 520, 270, 66, [-22, 4]),
      berry(r, "d", 700, 262, 68, [6, 24]),
      scoop(r),
      berry(r, "h", 540, 506, 60, [-12, -16]),
    ].join("");
  },
};

export default art;

function berry(r, id, x, y, R, [ex, ey], part = false) {
  const body = disc(r, x, y, R, R * 0.95, { jitter: 0.014 });
  const [cx, cy] = [x + ex, y + ey];
  return [
    ink(body, INK.indigo),
    inside(
      `blue-${id}`,
      body,
      ink(disc(r, x - R * 0.14, y - R * 0.16, R * 0.9), INK.cobalto) +
        // the waxy bloom, thickest where it catches the light
        ink(disc(r, x - R * 0.34, y - R * 0.36, R * 0.46, R * 0.38, { jitter: 0.3, count: 12, rot: -35 }), INK.cielo, 'opacity="0.55"') +
        ink(dots(r, 90, [x - R, y - R, x + R, y + R], [1.6, 3], (px, py) => Math.max(0, 1 - Math.hypot(px - x + R * 0.34, py - y + R * 0.36) / (R * 1.1))), INK.cielo),
    ),
    part ? "" : ink(smooth(star(cx, cy, 6, R * 0.34, R * 0.2, -80, r)), INK.indigo) + ink(disc(r, cx, cy, R * 0.15), INK.key),
  ].join("");
}

function scoop(r) {
  // the far wall, then the fruit in it, then the near wall over their feet
  const back = smooth([[492, 420], [540, 368], [640, 342], [738, 356], [786, 400], [760, 448], [640, 464], [530, 458]]);
  const front = [[484, 414, 1], [542, 446], [640, 458], [736, 440], [790, 394, 1], [788, 456], [740, 514], [650, 542], [560, 532], [508, 488]];
  const d = smooth(front);
  return [
    stroke([[764, 462], [820, 484], [884, 500]], [58, 62], INK.nogal),
    stroke([[764, 452], [820, 474], [884, 490]], [30, 32], INK.cuero),
    ink(back, INK.siena),
    berry(r, "e", 570, 396, 62, [-14, -18]),
    berry(r, "f", 688, 388, 64, [16, -20]),
    berry(r, "g", 632, 434, 58, [0, -22]),
    ink(d, INK.cuero),
    inside("blue-scoop", d, ink(smooth(front.map(([x, y, c]) => [x * 0.95 + 20, y * 0.95 + 8, c])), INK.canela) + ink(dots(r, 40, [500, 440, 780, 540], [1.8, 3]), INK.cuero)),
    stroke([[484, 414], [542, 446], [640, 458], [736, 440], [790, 394]], [20, 20], INK.arcilla, 64),
  ].join("");
}
