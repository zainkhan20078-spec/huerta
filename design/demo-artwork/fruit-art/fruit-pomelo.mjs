// Pomelo: the big one. Its cut face fills the frame so the thick white pith and the
// ruby segments can be read; a whole yellow fruit with a pink flush sits behind.
import { INK } from "../lib/inks.mjs";
import { ink } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth } from "../lib/shapes.mjs";
import { disc, mould, polar } from "../fruit-kit.mjs";

const art = {
  ground: INK.bosque,
  draw(r) {
    return [whole(r, 744, 432, 138), face(r, 588, 228, 212)].join("");
  },
};

export default art;

function whole(r, cx, cy, R) {
  const outline = oval(0, 0, R, R * 0.96, { count: 12, jitter: 0.01, r });
  return mould("pomelo-whole", outline, { at: [cx, cy], shade: INK.ocre, lit: INK.paja, f: 0.92 }, [
    ink(disc(r, cx + 30, cy + 10, R * 0.66, R * 0.56, { jitter: 0.14, count: 13 }), INK.rosa, 'opacity="0.55"'),
    ink(dots(r, 200, [cx - R, cy - R, cx + R, cy + R], [1.8, 3.4]), INK.oro),
    ink(glint(r, cx, cy, R, R * 0.96, { from: 196, to: 272, count: 40 }), INK.paper),
  ].join(""));
}

function face(r, cx, cy, R) {
  const at = polar(cx, cy, R, R * 0.95);
  const ring = (f, dx = 0, dy = 0) => smooth(oval(cx + dx, cy + dy, R * f, R * f * 0.95, { count: 14, jitter: 0.008, r }));
  let segments = "";
  let vesicles = "";
  let light = "";
  const count = 11;
  for (let i = 0; i < count; i++) {
    const a0 = -100 + (i * 360) / count + 2.4;
    const a1 = -100 + ((i + 1) * 360) / count - 2.4;
    const mid = (a0 + a1) / 2;
    segments += smooth([[...at(mid, 0.11), 1], at(a0 + 1, 0.36), at(a0, 0.66), at(a0 + 4, 0.76), at(mid, 0.78), at(a1 - 4, 0.76), at(a1, 0.66), at(a1 - 1, 0.36)]);
    for (let k = 0; k < 5; k++) {
      const a = mid + (k - 2) * 4.6 + (r() - 0.5) * 2;
      const from = 0.26 + r() * 0.24;
      const stripe = brush([at(mid + (a - mid) * 0.4, from), at(a, from + 0.16), at(a, from + 0.3)], (t) => 1 + 9 * t * (1 - t * 0.35), 10);
      if (k % 2) light += stripe;
      else vesicles += stripe;
    }
  }
  return [
    ink(ring(1, 14, 22), INK.ocre),
    ink(ring(1), INK.paja),
    ink(ring(0.945), INK.rosa),
    // the thick pith that tells it from an orange
    ink(ring(0.915), INK.paper),
    ink(ring(0.81), INK.cream),
    ink(segments, INK.coral),
    ink(vesicles, INK.rojo),
    ink(light, INK.rosa),
    ink(disc(r, cx, cy, R * 0.085, R * 0.078, { jitter: 0.18 }), INK.paper),
  ].join("");
}
