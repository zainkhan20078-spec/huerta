// Plátano macho, the cooking plantain: far bigger than a banana, flat-sided with hard
// ridges, green going black in patches. Cut on the bias, as it is for the pan.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { dots, oval, poly, smooth, spine } from "../lib/shapes.mjs";
import { disc, stroke, swell } from "../fruit-kit.mjs";

const art = {
  ground: INK.arcilla,
  draw(r) {
    return [
      plantain(r, "back", [[414, 40], [554, 62], [690, 132], [786, 244], [826, 356]], 138),
      plantain(r, "front", [[310, 122], [450, 170], [592, 242], [710, 340], [790, 450]], 156),
      chunk(r, 600, 466, 80, -12),
      chunk(r, 724, 516, 74, 20),
    ].join("");
  },
};

export default art;

function plantain(r, id, points, width) {
  const half = (t) => (width / 2) * Math.min(1, 0.3 + t * 2.6) * Math.min(1, 0.34 + (1 - t) * 3);
  const line = spine(points, 64);
  const at = (f) => line.map((p) => [p.x - p.ty * half(p.t) * f, p.y + p.tx * half(p.t) * f]);
  const body = poly([...at(1), ...at(-1).reverse()]);
  const band = (a, b) => poly([...at(a), ...at(b).reverse()]);
  const ridge = (f, w) => swell(at(f).filter((_, i) => i % 8 === 0 && i > 0 && i < 64), w);
  const xs = line.map((p) => p.x);
  const ys = line.map((p) => p.y);
  const box = [Math.min(...xs) - 60, Math.min(...ys) - 60, Math.max(...xs) + 60, Math.max(...ys) + 60];

  // the black patches that come before it turns yellow
  let bruises = "";
  let smudges = "";
  for (const t of [0.16, 0.34, 0.5, 0.66, 0.84]) {
    const p = line[Math.round(t * 64)];
    const f = (r() - 0.5) * 1.2;
    const [x, y] = [p.x - p.ty * half(p.t) * f, p.y + p.tx * half(p.t) * f];
    const rot = (Math.atan2(p.ty, p.tx) * 180) / Math.PI;
    bruises += smooth(oval(x, y, 30 + r() * 26, 8 + r() * 10, { count: 11, jitter: 0.55, rot, r }));
    smudges += smooth(oval(x + 6, y + 2, 9 + r() * 12, 3.5 + r() * 4, { count: 7, jitter: 0.5, rot, r }));
  }
  const tip = line[0];
  const end = line[line.length - 1];

  return [
    ink(body, INK.bosque),
    inside(
      `macho-${id}`,
      body,
      // three flat faces, each its own ink
      ink(band(-1, 0.5), INK.aceite) +
        ink(band(-1, -0.04), INK.oliva) +
        ink(band(-1, -0.58), INK.pera) +
        ink(ridge(-0.04, 6), INK.paja) +
        ink(ridge(0.5, 11), INK.umbria) +
        ink(ridge(-0.58, 5), INK.aceite) +
        ink(bruises, INK.nogal) +
        ink(smudges, INK.key) +
        ink(dots(r, 70, box, [1.8, 3.6]), INK.nogal),
    ),
    stroke([[tip.x + tip.tx * 10, tip.y + tip.ty * 10], [tip.x - tip.tx * 20, tip.y - tip.ty * 20], [tip.x - tip.tx * 40, tip.y - tip.ty * 40 - 6]], [width * 0.3, 20], INK.nogal),
    stroke([[end.x - end.tx * 16, end.y - end.ty * 16], [end.x + end.tx * 20, end.y + end.ty * 20], [end.x + end.tx * 46, end.y + end.ty * 46]], [width * 0.34, 30], INK.aceite),
    ink(disc(r, end.x + end.tx * 48, end.y + end.ty * 48, 20, 17), INK.nogal),
  ].join("");
}

/** A thick round cut off the fruit: five soft corners, thick skin, peach flesh, a three-rayed heart. */
function chunk(r, cx, cy, R, rot) {
  const corners = (f, dx = 0, dy = 0) =>
    smooth(
      Array.from({ length: 10 }, (_, i) => {
        const a = ((rot + i * 36) * Math.PI) / 180;
        const rad = R * f * (i % 2 ? 0.9 : 1.04);
        return [cx + dx + Math.cos(a) * rad, cy + dy + Math.sin(a) * rad * 0.9];
      }),
    );
  let heart = "";
  for (let i = 0; i < 3; i++) {
    const a = ((rot + 20 + i * 120) * Math.PI) / 180;
    heart += swell([[cx, cy], [cx + Math.cos(a) * R * 0.2, cy + Math.sin(a) * R * 0.18], [cx + Math.cos(a) * R * 0.42, cy + Math.sin(a) * R * 0.38]], 9);
    heart += disc(r, cx + Math.cos(a + 0.45) * R * 0.3, cy + Math.sin(a + 0.45) * R * 0.27, 4);
    heart += disc(r, cx + Math.cos(a - 0.45) * R * 0.3, cy + Math.sin(a - 0.45) * R * 0.27, 4);
  }
  return [
    ink(corners(1, 14, 30), INK.umbria),
    ink(corners(1, 8, 17), INK.aceite),
    ink(corners(1), INK.oliva),
    ink(corners(0.82), INK.paja),
    ink(corners(0.64), INK.cream),
    ink(heart, INK.canela),
    ink(disc(r, cx, cy, 8), INK.cuero),
  ].join("");
}
