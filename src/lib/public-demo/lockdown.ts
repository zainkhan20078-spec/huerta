import { log } from "../log";

/**
 * Second lock of the public demo. The first is that its build has no code that opens a real
 * database (src/lib/supabase/server.ts) and refuses to be made beside a shop's keys
 * (scripts/build-public-demo.mjs). This runs once when a server starts (src/instrumentation.ts),
 * before any request: whatever keys the project holds by mistake are forgotten.
 */

/** Every variable that names or unlocks something real (src/lib/env.ts, docs/DEPLOYMENT.md). */
const REAL_VARIABLES =
  /^(NEXT_PUBLIC_)?SUPABASE_|^POSTGRES_|^DATABASE_URL|^GEMINI_|^GOOGLE_|^TELEGRAM_|^TWILIO_|^OWNER_|^STAFF_PIN$|^AUTH_SECRET$|^CRON_SECRET$|^INTERNAL_API_SECRET$|^PUBLIC_BASE_URL$/;

export function lockDown(): void {
  const forgotten = Object.keys(process.env).filter((name) => REAL_VARIABLES.test(name));
  for (const name of forgotten) delete process.env[name];
  log.info("public_demo.started", { ignored_variables: forgotten.length });
}
