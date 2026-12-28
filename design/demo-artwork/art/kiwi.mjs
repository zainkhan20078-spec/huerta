// Kiwi Hayward: a cut face (green rays, pale heart, ring of black pips) and a whole
// furry one behind.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, smooth } from "../lib/shapes.mjs";

const art = {
  ground: INK.violeta,
  draw(r) {
    return [whole(r, 398, 150, 168, 126, -24), slice(r, 604, 298, 228, 212)].join("");
  },
};

export default art;

/** Short stiff hairs standing off an elliptical edge. */
function fuzz(r, cx, cy, rx, ry, rot, count, length, color) {
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  let d = "";
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + r() * 0.04;
    const at = (f, da = 0) => {
      const x = Math.cos(a + da) * rx * f;
      const y = Math.sin(a + da) * ry * f;
      return [cx + x * c - y * s, cy + x * s + y * c];
    };
    d += brush([at(0.97), at(1 + (length * (0.4 + r() * 0.6)) / rx, (r() - 0.5) * 0.07)], [5.5, 0.8], 4);
  }
  return ink(d, color);
}

function whole(r, cx, cy, rx, ry, rot) {
  const body = smooth(oval(cx, cy, rx, ry, { count: 11, rot, jitter: 0.012, r }));
  let hairs = "";
  let pale = "";
  for (let i = 0; i < 520; i++) {
    const x = cx + (r() - 0.5) * rx * 2;
    const y = cy + (r() - 0.5) * ry * 2.2;
    const a = ((rot + 64 + (r() - 0.5) * 26) * Math.PI) / 180;
    const hair = brush([[x, y], [x + Math.cos(a) * 11, y + Math.sin(a) * 11]], [3.4, 0.7], 3);
    if (i % 3) hairs += hair;
    else pale += hair;
  }
  return [
    fuzz(r, cx, cy, rx, ry, rot, 130, 13, INK.cuero),
    ink(body, INK.siena),
    inside("kiwi-whole", body, ink(smooth(oval(cx - 22, cy - 26, rx, ry, { count: 11, rot, r })), INK.cuero) + ink(hairs, INK.nogal) + ink(pale, INK.canela)),
    ink(smooth(oval(cx - rx * 0.88, cy + ry * 0.42, 16, 20, { count: 7, rot, jitter: 0.2, r })), INK.nogal),
  ].join("");
}

function slice(r, cx, cy, rx, ry) {
  const ring = (f, count = 13, jitter = 0.01) => smooth(oval(cx, cy, rx * f, ry * f, { count, jitter, r }));
  const at = (a, f) => [cx + Math.cos(a) * rx * f, cy + Math.sin(a) * ry * f];

  let rays = "";
  let pale = "";
  let pips = "";
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2 + (r() - 0.5) * 0.07;
    pale += brush([at(a, 0.24), at(a + (r() - 0.5) * 0.04, 0.52), at(a, 0.66 + r() * 0.16)], [12, 1.5], 12);
    rays += brush([at(a + 0.1, 0.92), at(a + 0.105, 0.72), at(a + 0.1, 0.56)], [10, 1], 10);
  }
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2 + (r() - 0.5) * 0.09;
    const f = 0.4 + (i % 2) * 0.09 + (r() - 0.5) * 0.04;
    const [x, y] = at(a, f);
    pips += smooth(oval(x, y, 11.5, 6.5, { count: 6, rot: (a * 180) / Math.PI, r }));
  }
  return [
    ink(smooth(oval(cx + 12, cy + 20, rx, ry, { count: 13, r })), INK.nogal),
    fuzz(r, cx, cy, rx, ry, 0, 170, 14, INK.cuero),
    ink(ring(1.0), INK.cuero),
    ink(ring(0.94), INK.lima),
    ink(rays, INK.hoja),
    ink(pale, INK.brote),
    ink(smooth(oval(cx, cy, rx * 0.25, ry * 0.22, { count: 11, jitter: 0.11, r })), INK.cream),
    ink(pips, INK.key),
    ink(dots(r, 40, [cx - 50, cy - 45, cx + 50, cy + 45], [1.5, 3], (x, y) => Math.max(0, 1 - Math.hypot(x - cx, y - cy) / 52)), INK.paja),
  ].join("");
}
