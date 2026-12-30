/**
 * Browser-only identifiers for the till. Call from event handlers, never during
 * render (impure: random values and localStorage).
 */

const DEVICE_ID_KEY = "fruterias.deviceId";
const DEVICE_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/** RFC 4122 v4 UUID; crypto.randomUUID needs a secure context, so fall back to getRandomValues. */
export function randomUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * What this browser calls itself, created on first use. The server names it by its signed cookie and ignores this, except
 * once for a tablet paired before that (src/lib/auth/till-name.ts): so it is still sent, and never changed.
 */
export function getDeviceId(): string | undefined {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing && DEVICE_ID_RE.test(existing)) return existing;
    const id = `pos-${randomUuid()}`;
    window.localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return undefined;
  }
}
