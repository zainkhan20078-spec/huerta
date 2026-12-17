import { AppError } from "../errors";

/**
 * Typed failures of the Gemini integration. Kept in its own module (no SDK import)
 * so route handlers and tests can depend on it while `gemini.ts` is mocked.
 */

export const AI_ERROR_CODES = [
  "AI_TIMEOUT",
  "AI_RATE_LIMITED",
  "AI_BLOCKED",
  "AI_BAD_OUTPUT",
  "AI_UNAVAILABLE",
  "AI_NOT_CONFIGURED",
  /** Gemini rejected the input itself (HTTP 400: undecodable image/PDF, unsupported content). */
  "AI_INVALID_INPUT",
] as const;

export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    /** Whether the wrapper may retry the call (429 / 5xx / timeouts). */
    readonly retryable: boolean = false,
    /** Upstream HTTP status when the failure came from the API. */
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export function isAiError(err: unknown): err is AiError {
  return err instanceof AiError;
}

/** User-facing (Spanish) explanation for each AI failure, used in per-file errors and HTTP bodies. */
export const AI_ERROR_MESSAGES_ES: Record<AiErrorCode, string> = {
  AI_TIMEOUT: "La IA tardó demasiado en responder. Vuelve a intentarlo.",
  AI_RATE_LIMITED: "El servicio de IA está saturado. Espera un minuto y vuelve a intentarlo.",
  AI_BLOCKED: "La IA se negó a analizar este archivo. Comprueba que es la foto correcta.",
  AI_BAD_OUTPUT: "La IA devolvió una respuesta no válida. Vuelve a intentarlo.",
  AI_UNAVAILABLE: "El servicio de IA no está disponible ahora mismo. Inténtalo en unos minutos.",
  AI_NOT_CONFIGURED: "La IA no está configurada (falta GEMINI_API_KEY).",
  AI_INVALID_INPUT: "La IA no pudo abrir este archivo. Haz una foto nueva o expórtalo de nuevo.",
};

/** HTTP answer of each AI failure, shared by both AI routes (the crate scan words two of them for photos). */
export const AI_ERRORS: Record<AiErrorCode, { status: number; message: string }> = {
  AI_TIMEOUT: { status: 504, message: AI_ERROR_MESSAGES_ES.AI_TIMEOUT },
  AI_RATE_LIMITED: { status: 429, message: AI_ERROR_MESSAGES_ES.AI_RATE_LIMITED },
  AI_BLOCKED: { status: 422, message: AI_ERROR_MESSAGES_ES.AI_BLOCKED },
  AI_BAD_OUTPUT: { status: 502, message: AI_ERROR_MESSAGES_ES.AI_BAD_OUTPUT },
  AI_UNAVAILABLE: { status: 503, message: AI_ERROR_MESSAGES_ES.AI_UNAVAILABLE },
  AI_NOT_CONFIGURED: { status: 503, message: AI_ERROR_MESSAGES_ES.AI_NOT_CONFIGURED },
  AI_INVALID_INPUT: { status: 422, message: AI_ERROR_MESSAGES_ES.AI_INVALID_INPUT },
};

/** The AppError a route answers for an AI failure. */
export function aiAppError(code: AiErrorCode, details?: unknown): AppError {
  return new AppError(AI_ERRORS[code].status, code, AI_ERRORS[code].message, details);
}
