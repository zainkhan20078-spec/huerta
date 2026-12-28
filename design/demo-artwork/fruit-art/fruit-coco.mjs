// Coco: the brown husked nut with its three pores, and one broken open on thick white
// meat, under the palm it fell from.
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, oval, poly, smooth, spine } from "../lib/shapes.mjs";
import { disc, mould, stroke, swell } from "../fruit-kit.mjs";

const art = {
  ground: INK.turquesa,
  draw(r) {
    return [
      frond([[870, 96], [720, 16], [560, 0], [420, 66]], 124),
      frond([[868, 40], [800, 150], [800, 250], [846, 346]], 84),
      whole(r, 602, 224, 164, 174),
      broken(r, 668, 458),
    ].join("");
  },
};

export default art;

/** A palm frond: a midrib with narrow blades hanging off both sides. */
function frond(line, length) {
  const points = spine(line, 40);
  let near = "";
  let far = "";
  for (let i = 3; i < 39; i += 2) {
    const p = points[i];
    const reach = length * Math.sin(Math.PI * Math.min(1, p.t * 0.85 + 0.08));
    for (const side of [1, -1]) {
      // blades sweep towards the tip of the frond
      const dx = -p.ty * side * 0.8 + p.tx * 0.62;
      const dy = p.tx * side * 0.8 + p.ty * 0.62;
      const blade = brush([[p.x, p.y], [p.x + dx * reach * 0.56, p.y + dy * reach * 0.56 + 4], [p.x + dx * reach, p.y + dy * reach + 22]], (t) => 3 + 22 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.1)), 14);
      if (side > 0) near += blade;
      else far += blade;
    }
  }
  return ink(far, INK.verde) + ink(near, INK.hoja) + ink(brush(line, [16, 3]), INK.lima);
}

/** Long coarse fibres, all running from the eye end to the far end. */
function fibres(r, cx, cy, rx, ry, count) {
  let dark = "";
  let light = "";
  for (let i = 0; i < count; i++) {
    const [x, y] = [cx + (r() - 0.5) * rx * 2, cy + (r() - 0.5) * ry * 2];
    const u = (x - cx) / rx;
    const len = 24 + r() * 22;
    const line = [[x, y - len / 2], [x + u * 9, y], [x + (r() - 0.5) * 8, y + len / 2]];
    if (i % 3) dark += brush(line, (t) => 1 + 4.4 * Math.sin(Math.PI * t), 8);
    else light += brush(line, (t) => 1 + 3.6 * Math.sin(Math.PI * t), 8);
  }
  return ink(dark, INK.nogal) + ink(light, INK.canela);
}

/** Loose hairs standing off the husk. */
function whiskers(r, cx, cy, rx, ry, count) {
  let d = "";
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    d += brush([[cx + c * rx * 0.96, cy + s * ry * 0.96], [cx + c * (rx + 8 + r() * 14) - s * 8, cy + s * (ry + 8 + r() * 14) + c * 8]], [5, 1.2], 4);
  }
  return ink(d, INK.cuero);
}

function whole(r, cx, cy, rx, ry) {
  const outline = oval(0, 0, rx, ry, { count: 14, jitter: 0.016, r });
  return [
    whiskers(r, cx, cy, rx, ry, 90),
    mould("coconut", outline, { at: [cx, cy], shade: INK.nogal, lit: INK.siena, f: 0.92 }, [
      ink(disc(r, cx - 46, cy - 40, rx * 0.56, ry * 0.52, { jitter: 0.14, count: 12 }), INK.cuero),
      fibres(r, cx, cy, rx, ry, 190),
    ].join("")),
    // the three pores
    ink(disc(r, cx - 36, cy - 108, 17, 21, { rot: -24 }) + disc(r, cx + 22, cy - 118, 17, 20, { rot: 12 }) + disc(r, cx - 2, cy - 68, 19, 17), INK.arcilla),
    ink(disc(r, cx - 41, cy - 113, 16, 19, { rot: -24 }) + disc(r, cx + 17, cy - 123, 16, 18, { rot: 12 }) + disc(r, cx - 7, cy - 73, 17, 15), INK.key),
  ].join("");
}

function broken(r, cx, cy) {
  const [rx, ry] = [176, 112];
  const ring = (f, dx = 0, dy = 0, jitter = 0.012) => smooth(oval(cx + dx, cy + dy, rx * f, ry * f, { count: 16, jitter, r }));
  // the rough broken lip of the shell, and the bowl of husk under it
  const bowl = poly([[cx - rx, cy], [cx - rx * 0.9, cy + ry * 0.86], [cx - rx * 0.4, cy + ry * 1.36], [cx + rx * 0.24, cy + ry * 1.42], [cx + rx * 0.82, cy + ry * 0.96], [cx + rx, cy]]);
  return [
    whiskers(r, cx, cy + 40, rx * 0.96, ry * 0.9, 50),
    ink(bowl, INK.nogal),
    inside("coconut-bowl", bowl, fibres(r, cx, cy + ry * 0.8, rx, ry * 0.7, 80)),
    ink(ring(1), INK.cuero),
    ink(ring(0.93), INK.nogal),
    ink(ring(0.86), INK.paper),
    ink(ring(0.62, 0, -2), INK.cream),
    ink(ring(0.55, 4, 4), INK.brote),
    // the milk left in the bottom, and the light on the far wall
    ink(smooth(oval(cx + 6, cy + 22, rx * 0.4, ry * 0.3, { count: 11, jitter: 0.08, r })), INK.cielo),
    ink(swell([[cx - 46, cy + 16], [cx - 20, cy + 34], [cx + 16, cy + 36]], 7), INK.paper),
    stroke([[cx - 84, cy - 14], [cx - 40, cy - 46], [cx + 20, cy - 52]], (t) => 2 + 8 * Math.sin(Math.PI * t), INK.arcilla),
    ink(dots(r, 26, [cx - 140, cy - 80, cx + 140, cy + 80], [1.8, 3], (x, y) => {
      const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
      return d > 0.62 && d < 0.82 ? 1 : 0;
    }), INK.cream),
  ].join("");
}
