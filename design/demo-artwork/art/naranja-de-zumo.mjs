// Naranja de zumo: small thin-skinned juice oranges, no navel, still green at the
// shoulder, and a half coming down on a ribbed squeezer. The eating orange is one
// big navel fruit and a wheel.
import { foliage, pointed } from "../lib/botany.mjs";
import { INK } from "../lib/inks.mjs";
import { ink, inside } from "../lib/print.mjs";
import { brush, dots, glint, oval, smooth, star } from "../lib/shapes.mjs";
import { disc, mould, pip, polar, stroke, swell } from "../lib/fruit.mjs";

const art = {
  ground: INK.ciruela,
  draw(r) {
    return [
      foliage([[600, 80], [530, 20], [440, 16], [360, 74]], pointed(46, 0.82), { side: -1, width: 5 }),
      orange(r, "left", 552, 138, 98),
      orange(r, "right", 728, 116, 88, true),
      squeezer(r, 652, 478),
      // juice falling from the half on to the point of the squeezer
      ink(pip(650, 354, 30, 17, 0) + pip(676, 338, 20, 12, 0), INK.oro),
      pressed(r, 648, 282, 108),
    ].join("");
  },
};

export default art;

function orange(r, id, cx, cy, R, green = false) {
  const outline = oval(0, 0, R, R * 0.97, { count: 12, jitter: 0.008, r });
  const box = [cx - R, cy - R, cx + R, cy + R];
  return [
    mould(`zumo-${id}`, outline, { at: [cx, cy], shade: INK.teja, lit: INK.naranja, f: 0.92, dx: -13, dy: -12 }, [
      // a juice orange often turns green again round the stalk
      green ? ink(disc(r, cx - 8, cy - R * 0.78, R * 0.72, R * 0.5, { jitter: 0.12, count: 13 }), INK.oliva, 'opacity="0.8"') : "",
      green ? ink(dots(r, 70, box, [1.8, 3.4], (x, y) => Math.max(0, 1 - Math.hypot(x - cx, y - (cy - R * 0.55)) / (R * 0.62))), INK.oliva) : "",
      // smooth thin skin: only a few pores, on the shaded side
      ink(dots(r, 60, box, [1.6, 2.8], (x, y) => Math.max(0, (x - cx) / R + (y - cy) / R - 0.1)), INK.teja),
      ink(glint(r, cx, cy, R, R * 0.97, { from: 188, to: 258, at: 0.72, count: 34, size: 4.6 }), INK.cream),
    ].join("")),
    ink(smooth(star(cx - 6, cy - R * 0.8, 5, 15, 7, -80, r)), INK.olivo),
    ink(disc(r, cx - 6, cy - R * 0.8, 5), INK.cuero),
  ].join("");
}

/** A half held cut side down, tipped so the wet face shows. */
function pressed(r, cx, cy, R) {
  const dome = [[-R, 0], [-R * 0.94, -R * 0.44], [-R * 0.64, -R * 0.78], [0, -R * 0.92], [R * 0.64, -R * 0.78], [R * 0.94, -R * 0.44], [R, 0], [R * 0.72, R * 0.3], [0, R * 0.44], [-R * 0.72, R * 0.3]];
  const ry = R * 0.42;
  const face = (f, dy = 0) => smooth(oval(cx, cy + dy, R * f, ry * f, { count: 14, jitter: 0.008, r }));
  const at = polar(cx, cy + 2, R * 0.86, ry * 0.82);
  let segments = "";
  for (let i = 0; i < 9; i++) {
    const a = i * 40 + 12;
    segments += smooth([[...at(a, 0.1), 1], at(a - 15, 0.6), at(a - 11, 0.92), at(a, 0.96), at(a + 11, 0.92), at(a + 15, 0.6)]);
  }
  return [
    ink(smooth(dome.map(([x, y]) => [cx + x + 9, cy + y + 13])), INK.key, 'opacity="0.45"'),
    mould("zumo-half", dome, { at: [cx, cy], shade: INK.teja, lit: INK.naranja, f: 0.92, dx: -14, dy: -12 }, [
      ink(dots(r, 50, [cx - R, cy - R, cx + R, cy], [1.6, 2.8], (x) => Math.max(0, (x - cx) / R)), INK.teja),
      ink(glint(r, cx, cy, R, R * 0.9, { from: 196, to: 262, at: 0.74, count: 32, size: 4.6 }), INK.cream),
    ].join("")),
    ink(face(1, 2), INK.naranja),
    ink(face(0.93, 2), INK.cream),
    ink(face(0.83, 2), INK.oro),
    ink(segments, INK.naranja),
    ink(disc(r, cx, cy + 2, 11, 6), INK.cream),
  ].join("");
}

/** A shallow dish of juice with the ribbed cone standing in it. */
function squeezer(r, cx, cy) {
  const bowl = [[-178, 0], [-152, 58], [-92, 90], [0, 100], [92, 90], [152, 58], [178, 0], [120, 40], [0, 56], [-120, 40]];
  const cone = [[-88, 6], [-70, -30], [-42, -76], [-18, -108], [0, -116], [18, -108], [42, -76], [70, -30], [88, 6], [46, 24], [0, 30], [-46, 24]];
  const at = (pts) => pts.map(([x, y]) => [cx + x, cy + y]);
  const d = smooth(at(bowl));
  const c = smooth(at(cone));
  const ribs = [[-72, 14], [-38, 25], [2, 30], [42, 24], [74, 10]].map(([x, y]) => swell(at([[0, -110], [x * 0.56, y - 56], [x, y]]), 11)).join("");
  return [
    // the pouring lip
    ink(smooth(at([[-160, -26], [-222, -34, 1], [-188, 0], [-166, 14]])), INK.paper),
    ink(d, INK.lavanda),
    inside("zumo-bowl", d, ink(smooth(at(bowl.map(([x, y]) => [x * 0.94 - 14, y * 0.94 - 6]))), INK.paper)),
    ink(smooth(oval(cx, cy, 180, 60, { count: 16, jitter: 0.006, r })), INK.paper),
    ink(smooth(oval(cx, cy + 3, 154, 47, { count: 16, jitter: 0.006, r })), INK.teja),
    ink(smooth(oval(cx - 4, cy + 7, 146, 41, { count: 16, jitter: 0.008, r })), INK.naranja),
    ink(brush(at([[-124, 2], [-112, 22], [-84, 34]]), (t) => 2 + 10 * Math.sin(Math.PI * t), 20), INK.oro),
    ink(c, INK.lavanda),
    inside("zumo-cone", c, ink(smooth(at(cone.map(([x, y]) => [x * 0.92 - 10, y * 0.98 - 3]))), INK.paper) + ink(ribs, INK.lila)),
    stroke(at([[-96, 12], [-50, 30], [0, 36], [50, 30], [96, 12]]), [9, 9], INK.oro),
  ].join("");
}
