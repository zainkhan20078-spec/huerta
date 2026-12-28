/**
 * The hosted public showcase (docs/PUBLIC_DEMO.md): first of its two keys, the server's env
 * flag. The second is the database marker (./state.ts). Unlike DEMO_MODE (src/lib/demo,
 * in-process, never in production) this runs in production, against its own Supabase project.
 */

/** PUBLIC_DEMO values that mean off, besides unset. Anything else but "1" stops the server. */
export const PUBLIC_DEMO_OFF: readonly string[] = ["", "0", "false", "off"];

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

/** Who the demo's invoices, waste entries and transfer requests are signed by. Anything unsigned counts as real data. */
export const DEMO_SUPPLIER_NAME = "Hortofrutícola El Cierzo Imaginario S.L.";
export const DEMO_SPOILAGE_NOTE = "Demo: merma de visitante";
const DEMO_SIGNATURE = "Demo · ";
export const demoRequestedBy = (requestedBy: string): string => `${DEMO_SIGNATURE}${requestedBy}`;
/** The demo's own signature on a transfer request ("Demo · Caja 2"): for its guards, not for people. */
export const isDemoRequester = (requestedBy: string | null): boolean => requestedBy?.startsWith(DEMO_SIGNATURE) ?? false;

/**
 * What the demo's per-visitor limits count: an IPv4 address, or the /64 of an IPv6 one (one
 * household or server holds the whole /64).
 */
export function visitorNetwork(ip: string): string {
  const bare = ip.split("%")[0].toLowerCase();
  if (!bare.includes(":")) return bare;
  if (bare.includes(".")) return bare.slice(bare.lastIndexOf(":") + 1); // IPv4-mapped
  const [head, tail = ""] = bare.split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  const zeros = bare.includes("::") ? Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0") : [];
  const groups = [...left, ...zeros, ...right].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, ""));
  return `${groups.join(":")}::/64`;
}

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
  maxSaleLines: 15,
  maxGramsPerSale: 40_000,
  maxSaleAgeHours: 24,
  maxCratesPerRequest: 20,
  maxDeliveryCrates: 100,
  maxDeliveryKg: 2_000,
  minKgPerCrate: 0.1,
} as const;
