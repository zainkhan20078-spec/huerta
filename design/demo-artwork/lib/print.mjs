// The "press": every picture goes through the same ground, rough ink edge, uneven
// ink coverage and paper flecks, so they look pulled from one print run.
import { INK, readsAsYellow } from "./inks.mjs";
import { dots, rng } from "./shapes.mjs";

export const WIDTH = 800;
export const HEIGHT = 600;
/** Drawn past the trim and cut off afterwards, so the rough-ink filter never meets the frame. */
export const BLEED = 24;

/** `art` is { slug, ground, draw(random) }. Returns a complete SVG document, bleed included. */
export function print(art) {
  if (readsAsYellow(art.ground)) throw new Error(`${art.slug}: yellow and amber grounds are reserved for OFERTA`);
  const r = rng(art.slug);
  const body = art.draw(r);
  const flecks = dots(rng(`${art.slug}/paper`), 300, [0, 0, WIDTH, HEIGHT], [0.7, 1.7]);
  const [w, h] = [WIDTH + BLEED * 2, HEIGHT + BLEED * 2];
  const sheet = `x="${-BLEED}" y="${-BLEED}" width="${w}" height="${h}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${-BLEED} ${-BLEED} ${w} ${h}">
<defs>
<filter id="edge" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="0.055" numOctaves="2" seed="11" result="n"/>
<feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G"/>
</filter>
<filter id="mottle" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency="0.018 0.024" numOctaves="3" seed="23" result="n"/>
<feColorMatrix type="matrix" values="0 0 0 0 0.90  0 0 0 0 0.86  0 0 0 0 0.84  0 0 0 0.75 -0.2"/>
</filter>
</defs>
<g filter="url(#edge)">
<rect ${sheet} fill="${art.ground}"/>
${body}
</g>
<rect ${sheet} filter="url(#mottle)" style="mix-blend-mode:multiply"/>
<path d="${flecks}" fill="${INK.paper}" opacity="0.34"/>
</svg>
`;
}

/** A shape printed over another: the overlap mixes like two inks. */
export const over = (d, fill, extra = "") => `<path d="${d}" fill="${fill}" style="mix-blend-mode:multiply" ${extra}/>`;

/** Plain flat ink. */
export const ink = (d, fill, extra = "") => `<path d="${d}" fill="${fill}" ${extra}/>`;

/** Keeps `content` inside the shape `d`. `id` must be unique within one picture. */
export const inside = (id, d, content) => `<clipPath id="${id}"><path d="${d}"/></clipPath><g clip-path="url(#${id})">${content}</g>`;
