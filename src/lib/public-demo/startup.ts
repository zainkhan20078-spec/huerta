import "server-only";
import { ConfigError } from "../env";
import { log } from "../log";
import { isPublicDemoRequested } from "./config";
import { demoDb, isMissingFunction, isPublicDemoForDisplay } from "./state";

/**
 * Start-up checks against mixing up the shop and the showcase. Called once per server
 * instance (src/instrumentation.ts). A database that cannot be reached changes nothing: the
 * server starts as it would without these checks.
 */

const FORBIDDEN = ["GEMINI_API_KEY", "TELEGRAM_BOT_TOKEN", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"] as const;

/** A cold start of a real shop must not wait long for this. */
const PROBE_TIMEOUT_MS = 3_000;

/** Was supabase/demo/setup.sql ever run on this database? false when it cannot be asked. */
async function isDemoDatabase(): Promise<boolean> {
  try {
    const { data, error } = await demoDb().rpc("public_demo_installed").abortSignal(AbortSignal.timeout(PROBE_TIMEOUT_MS));
    if (error && !isMissingFunction(error)) log.warn("public_demo.startup_check_failed", {}, error);
    return !error && data === true;
  } catch (err) {
    log.warn("public_demo.startup_check_failed", {}, err);
    return false;
  }
}

export async function assertDemoStartup(): Promise<void> {
  if (!isPublicDemoRequested()) {
    if (!(await isDemoDatabase())) return;
    throw new ConfigError(
      "This database was set up as a public demo (supabase/demo/setup.sql). It is emptied every night and must not hold real sales. " +
        "Point the shop at its own database (docs/PUBLIC_DEMO.md).",
    );
  }
  const present = FORBIDDEN.filter((name) => process.env[name]?.trim());
  // Both keys, as everywhere: a real shop with the flag set by mistake keeps starting.
  if (present.length === 0 || !(await isPublicDemoForDisplay())) return;
  throw new ConfigError(
    `PUBLIC_DEMO=1 is set together with real credentials (${present.join(", ")}). If this is the real shop, unset PUBLIC_DEMO ` +
      "and keep the credentials. The public demo is a separate project that never had them.",
  );
}
