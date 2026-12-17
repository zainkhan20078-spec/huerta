import { AppError } from "../errors";
import { shopIdFromPosPath, type SessionClaims } from "./session-token";

/**
 * The PIN policy (ARCHITECTURE.md §5), as a pure function. The login action
 * (src/app/login/actions.ts) only coordinates: limiter -> decideLogin -> cookies.
 */

export const LOGIN_MESSAGES = {
  invalidPin: "Introduce 4 dígitos.",
  unavailable: "No se puede verificar el PIN ahora. Inténtalo en un momento.",
  lockedClient: "Demasiados intentos. Espera 15 minutos.",
  // Global lock: it lasts as long as someone keeps failing, so no fixed wait is promised.
  lockedGlobal: "Demasiados intentos fallidos en el sistema. Inténtalo más tarde o entra desde un dispositivo que ya hayas usado.",
  lockedStaffPinOnly: "Demasiados intentos fallidos en el sistema. En este dispositivo ahora solo funciona el PIN de tienda.",
  wrongPin: "PIN incorrecto.",
  chooseShop: "El PIN de tienda solo abre una caja. Elige la tienda desde el inicio.",
} as const;

export function loginUnavailable(cause: unknown): AppError {
  return new AppError(503, "UNAVAILABLE", LOGIN_MESSAGES.unavailable, undefined, { cause });
}

export function loginLocked(message: string): AppError {
  return new AppError(429, "LOCKED", message);
}

export interface LoginFacts {
  /** The typed PIN equals OWNER_PIN (compared in constant time). */
  matchesOwner: boolean;
  /** The typed PIN equals STAFF_PIN (compared in constant time). */
  matchesStaff: boolean;
  /** Sanitized post-login destination (sanitizeNextPath), or null. */
  next: string | null;
  /** A paired till during a global lockout: only STAFF_PIN may succeed. */
  staffPinOnly: boolean;
}

export type LoginDecision =
  /** Mark the attempt succeeded, issue the session, go to `redirectTo`. */
  | { kind: "grant"; session: SessionClaims; redirectTo: string }
  /** Right STAFF_PIN but no till in `next`: mark succeeded, no session. */
  | { kind: "choose_shop" }
  /** Wrong PIN: the provisional failure written by the limiter stays. */
  | { kind: "wrong_pin" }
  /** Global lockout on a staff till and not STAFF_PIN: same answer for OWNER_PIN and a wrong PIN (no oracle). */
  | { kind: "staff_pin_only" };

export function decideLogin({ matchesOwner, matchesStaff, next, staffPinOnly }: LoginFacts): LoginDecision {
  if (staffPinOnly && !matchesStaff) return { kind: "staff_pin_only" };
  const tillShop = next === null ? null : shopIdFromPosPath(next);
  if (matchesOwner) {
    // On a till the owner PIN unlocks only that till: no owner session is left behind for staff.
    const session: SessionClaims = tillShop === null ? { role: "owner" } : { role: "staff", shopId: tillShop };
    return { kind: "grant", session, redirectTo: next ?? "/admin" };
  }
  if (matchesStaff) {
    if (next === null || tillShop === null) return { kind: "choose_shop" };
    return { kind: "grant", session: { role: "staff", shopId: tillShop }, redirectTo: next };
  }
  return { kind: "wrong_pin" };
}
