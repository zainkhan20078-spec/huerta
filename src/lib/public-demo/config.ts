import { PUBLISHED_PINS } from "./flag.mjs";

/**
 * The hosted public showcase (docs/PUBLIC_DEMO.md).
 *
 * PUBLIC_DEMO is read once, when the app is BUILT: next.config.ts writes "1" or "" into the code
 * in place of process.env.PUBLIC_DEMO. A shop build therefore has no demo in it, and a demo build
 * has no way to a real database in it. Changing the variable does nothing until the next build.
 *
 * Where a whole module or a value must stay out of a shop's build, the condition is written out
 * (process.env.PUBLIC_DEMO === "1"): only then does the compiler drop it. scripts/check-build.mjs
 * checks the result.
 */
export function isPublicDemo(): boolean {
  return process.env.PUBLIC_DEMO === "1";
}

/** The published PINs. The demo has nothing to protect: each visitor changes only their own copy. */
export const DEMO_PINS = { ownerPin: PUBLISHED_PINS[0], staffPin: PUBLISHED_PINS[1] };

/** Signs the demo's cookies. Random, made by scripts/build-public-demo.mjs for every build. */
export function demoSecret(): string {
  const secret = process.env.PUBLIC_DEMO_SECRET;
  if (!secret) throw new Error("PUBLIC_DEMO=1 without a demo build: run `npm run build`.");
  return secret;
}
