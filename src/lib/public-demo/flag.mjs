/**
 * What PUBLIC_DEMO says, for everything that reads it: both halves of `npm run build`
 * (scripts/build-public-demo.mjs, next.config.ts). Spaces around the value and capitals do not
 * matter. Anything that is not a clear yes or no stops the build: guessing could publish the wrong
 * site. Never quotes the value, which may have been pasted there by mistake.
 * @param {Record<string, string | undefined>} env
 * @returns {boolean} true for the public demo, false for a real shop
 */
export function isDemoBuild(env) {
  const value = (env.PUBLIC_DEMO ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on", "si", "sí"].includes(value)) return true;
  if (["", "0", "false", "no", "off"].includes(value)) return false;
  throw new Error("PUBLIC_DEMO has a value that is neither yes nor no. Write 1 if this is the public demo; delete the variable if this is a real shop.");
}

/** Printed in the demo's guide and on its PIN screen, so no real shop may use them. */
export const PUBLISHED_PINS = ["1234", "5678"];
