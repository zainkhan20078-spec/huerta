import { AppError } from "../errors";

/**
 * 401 / 403 failures. Pure (no next/headers) so src/proxy.ts answers with exactly the
 * same codes and messages as the handlers behind it.
 */
export class AuthError extends AppError {
  declare readonly status: 401 | 403;
  declare readonly code: "UNAUTHENTICATED" | "FORBIDDEN";

  constructor(status: 401 | 403, code: "UNAUTHENTICATED" | "FORBIDDEN", message: string) {
    super(status, code, message);
    this.name = "AuthError";
  }
}

/** No valid PIN session (missing, expired or tampered cookie). */
export function sessionExpired(): AuthError {
  return new AuthError(401, "UNAUTHENTICATED", "Sesión caducada. Introduce el PIN.");
}

/** A staff session where the owner is required. */
export function ownerOnly(): AuthError {
  return new AuthError(403, "FORBIDDEN", "Solo el encargado puede hacer esto.");
}

/** A staff session of another shop. */
export function otherShop(): AuthError {
  return new AuthError(403, "FORBIDDEN", "Este dispositivo no tiene acceso a esta tienda.");
}

/** A machine caller (cron, webhook) without the right secret or signature header. */
export function notAuthorized(): AuthError {
  return new AuthError(401, "UNAUTHENTICATED", "No autorizado.");
}
