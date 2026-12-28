/**
 * The hosted public showcase (docs/PUBLIC_DEMO.md): first of its two keys, the server's env
 * flag. The second is the database marker (./state.ts). Unlike DEMO_MODE (src/lib/demo,
 * in-process, never in production) this runs in production, against its own Supabase project.
 */

export function isPublicDemoRequested(): boolean {
  return process.env.PUBLIC_DEMO === "1";
}

/**
 * The published PINs of the demo. Constants on purpose: nothing from the environment is ever
 * shown, and they are accepted only with both keys (src/app/login/actions.ts).
 */
export const DEMO_PINS = { ownerPin: "1234", staffPin: "5678" } as const;

/** sales.device_id of every visitor's till: the nightly reset refuses a database with any other. */
export const DEMO_TILL_DEVICE_ID = "public-demo-till";

/** notification.error of a transfer requested in the demo, where no alert is ever sent. */
export const DEMO_NOTIFICATION_CODE = "PUBLIC_DEMO";

/**
 * Demo cookies carry their own audience, so one is never accepted by a real shop, even with
 * the same AUTH_SECRET. By the flag alone: the proxy verifies tokens without a database.
 */
export function tokenAudience(base: string): string {
  return isPublicDemoRequested() ? `${base}-public-demo` : base;
}

/** Limits on what an anonymous visitor may type. The catalogue's dearest item is under 15 €/kg. */
export const DEMO_LIMITS = {
  minPricePerKg: 0.1,
  maxPricePerKg: 60,
  maxGramsPerLine: 15_000,
  maxSaleLines: 30,
  maxGramsPerSale: 60_000,
  maxSaleAgeHours: 24,
  maxCratesPerRequest: 20,
  maxDeliveryCrates: 100,
  maxDeliveryKg: 2_000,
  minKgPerCrate: 0.1,
} as const;
