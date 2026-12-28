// Piña: the barrel of diamond eyes under its stiff spiked crown, with a ring cut from
// another and the core punched out.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, poly, smooth } from "../lib/shapes.mjs";
import { disc, mould, polar } from "../fruit-kit.mjs";

const art = {
  ground: INK.vino,
  draw(r) {
    return [crown(), body(r), ring(r, 754, 486, 98)].join("");
  },
};

export default art;

function crown() {
  // [tip, how far the blade bows, width, ink]
  const blades = [
    [[414, 88], -52, 46, INK.bosque], [[780, 74], 56, 46, INK.bosque], [[456, 8], -44, 50, INK.olivo], [[738, -6], 46, 50, INK.olivo],
    [[530, -40], -30, 54, INK.verde], [[668, -44], 34, 54, INK.verde], [[600, -56], -8, 56, INK.olivo],
    [[470, 150], -46, 40, INK.verde], [[742, 148], 48, 40, INK.verde], [[538, 40], -36, 44, INK.hoja], [[658, 36], 36, 44, INK.hoja],
    [[606, 16], 6, 46, INK.verde],
  ];
  const foot = [600, 208];
  return blades
    .map(([tip, bow, width, colour]) => {
      const mid = [(foot[0] + tip[0]) / 2 + bow, (foot[1] + tip[1]) / 2 - Math.abs(bow) * 0.34];
      const line = [foot, mid, tip];
      return ink(brush(line, (t) => width * Math.pow(1 - t, 0.62) + 2.5, 40), colour) + ink(brush(line, (t) => width * 0.22 * (1 - t) + 1.5, 40), INK.salvia, 'opacity="0.7"');
    })
    .join("");
}

function body(r) {
  const [cx, cy, rx, ry] = [600, 374, 154, 200];
  const outline = [[0, -188], [78, -182], [132, -130], [154, -40], [152, 66], [122, 148], [62, 196], [0, 204], [-62, 196], [-122, 148], [-152, 66], [-154, -40], [-132, -130], [-78, -182]];
  // two families of spiral furrows cut the skin into lozenges, narrower near the edges
  const bend = (u) => cx + rx * 1.04 * Math.sin(Math.max(-1, Math.min(1, u)) * 1.38);
  let furrows = "";
  let eyes = "";
  let tufts = "";
  let lights = "";
  const step = 0.42;
  for (let k = -9; k <= 9; k++) {
    for (const dir of [1, -1]) {
      const line = Array.from({ length: 9 }, (_, i) => {
        const v = -1 + i / 4;
        return [bend(k * step + dir * v * 0.92), cy + v * ry + 4];
      });
      furrows += brush(line, () => 8, 40);
    }
  }
  for (let row = -5; row <= 5; row++) {
    for (let col = -6; col <= 6; col++) {
      const u = col * step + (Math.abs(row) % 2 ? step / 2 : 0);
      const v = (row * step) / (2 * 0.92);
      if (Math.abs(u) > 1.02 || Math.abs(v) > 1) continue;
      const [x, y] = [bend(u), cy + v * ry + 4];
      const w = Math.max(0.42, Math.cos(u * 1.18));
      eyes += poly([[x, y - 30], [x + 24 * w, y], [x, y + 30], [x - 24 * w, y]]);
      lights += poly([[x - 2, y - 22], [x + 8 * w, y - 4], [x - 4, y + 8], [x - 16 * w, y - 2]]);
      tufts += poly([[x - 9 * w, y + 2], [x, y - 3], [x + 9 * w, y + 2], [x + 2, y + 18]]);
    }
  }
  const d = smooth(outline.map(([x, y]) => [cx + x, cy + y]));
  return [
    mould("pina", outline, { at: [cx, cy], shade: INK.siena, lit: INK.cuero, f: 0.93 }, [
      ink(eyes, INK.ocre),
      ink(lights, INK.oro),
      ink(furrows, INK.nogal),
      ink(tufts, INK.aceite),
      ink(dots(r, 70, [cx - rx, cy - ry, cx + rx, cy + ry], [1.8, 3]), INK.paja),
    ].join("")),
    // green still at the shoulders
    inside("pina-shoulder", d, ink(smooth(oval(cx, cy - ry - 6, 136, 52, { count: 15, jitter: 0.2, r })), INK.oliva, 'opacity="0.75"')),
  ].join("");
}

function ring(r, cx, cy, R) {
  const circle = (f, dx = 0, dy = 0, count = 14) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.9, { count, jitter: 0.012, r }));
  const at = polar(cx, cy, R, R * 0.9);
  let fibres = "";
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * 360 + r() * 7;
    fibres += brush([at(a, 0.34), at(a + 3, 0.6), at(a, 0.82)], [2, 9], 10);
  }
  return [
    ink(circle(1.04, 10, 18), INK.nogal),
    ink(circle(1.04), INK.cuero),
    ink(circle(0.9), INK.paja),
    ink(fibres, INK.oro),
    ink(circle(0.34, 0, 0, 11), INK.cream),
    ink([0, 1, 2, 3, 4, 5, 6].map((i) => disc(r, ...at(i * 51 + 8, 0.17), 5.5)).join(""), INK.arcilla),
    ink(disc(r, cx, cy, R * 0.07), INK.oro),
  ].join("");
}
