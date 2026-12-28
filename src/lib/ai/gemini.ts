import "server-only";
import { GoogleGenAI, type GenerateContentParameters, type Part } from "@google/genai";
import type { z } from "zod";
import type { DemoAiRequest } from "../demo/ai-responder";
import { isDemoAi } from "../demo/config";
import { isPublicDemo } from "../public-demo/config";
import { ConfigError, getGeminiEnv } from "../env";
import { log, zodSummary } from "../log";
import { AiError } from "./errors";
import type { GeminiJsonSchema } from "./gemini-schema";

export { AiError, isAiError, AI_ERROR_MESSAGES_ES, type AiErrorCode } from "./errors";

/**
 * Thin, defensive wrapper around `@google/genai` for structured (JSON-schema) output.
 *
 * - Lazy singleton client (env read on first use, never at import time).
 * - Per-attempt AbortController timeout plus an optional absolute deadline so a
 *   route never outlives its `maxDuration`.
 * - Retries (max 2, exponential backoff + jitter) ONLY on 429 / 500 / 503 / timeouts.
 * - Every failure surfaces as a typed AiError; every success is Zod-validated.
 * - Never logs request parts (image bytes) or model output.
 * - Demo mode without GEMINI_API_KEY (isDemoAi, never in production) answers with the
 *   canned results of src/lib/demo/ai-responder.ts, validated like a real answer. So does the
 *   public demo (src/lib/public-demo).
 */

export const DEFAULT_TIMEOUT_MS = 40_000;
export const DEFAULT_MAX_RETRIES = 2;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 8_000;
/** Do not start (or retry) an attempt with less time than this left before the deadline. */
const MIN_ATTEMPT_MS = 4_000;

/** Structural subset of GenerateContentResponse we rely on (lets tests pass plain objects). */
export interface GenAIResponseLike {
  candidates?: ReadonlyArray<{
    content?: { parts?: ReadonlyArray<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

export interface GenAIClientLike {
  models: { generateContent(params: GenerateContentParameters): Promise<GenAIResponseLike> };
}

let cached: { apiKey: string; client: GoogleGenAI } | null = null;

function readGeminiEnv(): { apiKey: string; model: string } {
  try {
    return getGeminiEnv();
  } catch (err) {
    if (err instanceof ConfigError) throw new AiError("AI_NOT_CONFIGURED", err.message);
    throw err;
  }
}

/** Lazy singleton Gemini client. Throws AiError("AI_NOT_CONFIGURED") without GEMINI_API_KEY. */
export function getGenAI(): GoogleGenAI {
  const { apiKey } = readGeminiEnv();
  if (cached && cached.apiKey === apiKey) return cached.client;
  const client = new GoogleGenAI({ apiKey, vertexai: false });
  cached = { apiKey, client };
  return client;
}

/** Fails fast (before reading uploads or calling the DB) when Gemini is not configured. */
export function assertAiConfigured(): void {
  if (isDemoAi() || isPublicDemo()) return;
  readGeminiEnv();
}

export interface GenerateStructuredOptions<S extends z.ZodType> {
  /** Short tag for logs, e.g. "invoice#2" (never include file names or content). */
  label: string;
  parts: Part[];
  jsonSchema: GeminiJsonSchema;
  zodSchema: S;
  systemInstruction: string;
  /** Per-attempt timeout. Default 40 s. */
  timeoutMs?: number;
  /** Absolute epoch-ms deadline across all attempts (route budget). */
  deadlineAt?: number;
  thinkingBudget?: number;
  temperature?: number;
  maxOutputTokens?: number;
  maxRetries?: number;
}

export interface GenerateStructuredDeps {
  client?: GenAIClientLike;
  model?: string;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  now?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Exponential backoff with jitter: base·2^attempt capped, scaled into [50 %, 100 %]. */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** attempt);
  return Math.round(exp * (0.5 + random() * 0.5));
}

function hasNumericStatus(err: unknown): err is Error & { status: number } {
  return err instanceof Error && "status" in err && typeof (err as { status: unknown }).status === "number";
}

/** Maps anything thrown by the SDK (ApiError with .status, fetch/abort errors) to an AiError. */
export function classifyGeminiError(err: unknown): AiError {
  if (err instanceof AiError) return err;
  if (hasNumericStatus(err)) {
    const { status } = err;
    const detail = `Gemini HTTP ${status}`;
    if (status === 429) return new AiError("AI_RATE_LIMITED", detail, true, status);
    if (status === 500 || status === 503) return new AiError("AI_UNAVAILABLE", detail, true, status);
    if (status === 408 || status === 504) return new AiError("AI_TIMEOUT", detail, true, status);
    if (status === 401 || status === 403 || status === 404) return new AiError("AI_NOT_CONFIGURED", detail, false, status);
    if (status === 400) {
      // An invalid key is reported as 400 INVALID_ARGUMENT too; everything else is about our input.
      return /api[ _-]?key/i.test(err.message)
        ? new AiError("AI_NOT_CONFIGURED", `${detail} (API key rejected)`, false, status)
        : new AiError("AI_INVALID_INPUT", detail, false, status);
    }
    return new AiError("AI_UNAVAILABLE", detail, false, status);
  }
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return new AiError("AI_TIMEOUT", "Gemini request aborted", true);
  }
  const name = err instanceof Error ? err.name : typeof err;
  return new AiError("AI_UNAVAILABLE", `Gemini call failed (${name})`, false);
}

const BLOCKING_FINISH_REASONS: ReadonlySet<string> = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
]);

function stripCodeFence(text: string): string {
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  return m ? m[1] : text;
}

/**
 * Extracts the JSON payload of the first candidate, rejecting blocked prompts,
 * empty candidates, finishReason != STOP and non-JSON text.
 */
export function extractJsonPayload(response: GenAIResponseLike): unknown {
  const blockReason = response.promptFeedback?.blockReason;
  if (blockReason && blockReason !== "BLOCKED_REASON_UNSPECIFIED") {
    throw new AiError("AI_BLOCKED", `prompt blocked (${blockReason})`);
  }
  const candidate = response.candidates?.[0];
  if (!candidate) throw new AiError("AI_BAD_OUTPUT", "response has no candidates");

  const finish = candidate.finishReason;
  if (finish !== undefined && finish !== "STOP") {
    if (BLOCKING_FINISH_REASONS.has(finish)) throw new AiError("AI_BLOCKED", `generation stopped (${finish})`);
    throw new AiError("AI_BAD_OUTPUT", `generation stopped (${finish})`);
  }

  const text = (candidate.content?.parts ?? [])
    .filter((p) => p.thought !== true && typeof p.text === "string")
    .map((p) => p.text)
    .join("")
    .trim();
  if (!text) throw new AiError("AI_BAD_OUTPUT", "response text is empty");

  try {
    return JSON.parse(stripCodeFence(text));
  } catch {
    throw new AiError("AI_BAD_OUTPUT", "response text is not valid JSON");
  }
}

function validateOutput<S extends z.ZodType>(payload: unknown, schema: S, label: string): z.infer<S> {
  const parsed = schema.safeParse(payload);
  if (parsed.success) return parsed.data;
  log.warn("ai.gemini.output_invalid", { label, issues: zodSummary(parsed.error) });
  throw new AiError("AI_BAD_OUTPUT", "response does not match the expected schema");
}

const TIMEOUT_SENTINEL = Symbol("gemini-timeout");

async function callOnce<S extends z.ZodType>(
  client: GenAIClientLike,
  model: string,
  opts: GenerateStructuredOptions<S>,
  timeoutMs: number,
): Promise<GenAIResponseLike> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Racing guarantees the timeout even if the SDK ignores the abort signal.
  const timeout = new Promise<typeof TIMEOUT_SENTINEL>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(TIMEOUT_SENTINEL);
    }, timeoutMs);
  });
  try {
    const call = client.models.generateContent({
      model,
      contents: [{ role: "user", parts: opts.parts }],
      config: {
        systemInstruction: opts.systemInstruction,
        responseMimeType: "application/json",
        responseJsonSchema: opts.jsonSchema,
        temperature: opts.temperature ?? 0,
        ...(opts.maxOutputTokens !== undefined ? { maxOutputTokens: opts.maxOutputTokens } : {}),
        ...(opts.thinkingBudget !== undefined ? { thinkingConfig: { thinkingBudget: opts.thinkingBudget } } : {}),
        abortSignal: controller.signal,
      },
    });
    // A late rejection after the timeout must not become an unhandled rejection.
    call.catch(() => undefined);
    const winner = await Promise.race([call, timeout]);
    if (winner === TIMEOUT_SENTINEL) throw new AiError("AI_TIMEOUT", `no response within ${timeoutMs} ms`, true);
    return winner;
  } catch (err) {
    if (controller.signal.aborted) throw new AiError("AI_TIMEOUT", `no response within ${timeoutMs} ms`, true);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** What a demo answers in Gemini's place. The conditions are written out so that a real shop's build leaves the invented answers out. */
async function demoAnswer(request: DemoAiRequest): Promise<{ output: unknown } | null> {
  if (process.env.PUBLIC_DEMO === "1") return { output: await (await import("../public-demo/scan")).publicDemoStructuredOutput(request) };
  if (process.env.NODE_ENV !== "production" && isDemoAi()) return { output: (await import("../demo/ai-responder")).demoStructuredOutput(request) };
  return null;
}

/**
 * Calls Gemini with a strict response JSON schema and returns the Zod-validated object.
 * Throws AiError on every failure.
 */
export async function generateStructured<S extends z.ZodType>(opts: GenerateStructuredOptions<S>, deps: GenerateStructuredDeps = {}): Promise<z.infer<S>> {
  const demo = deps.client === undefined ? await demoAnswer(opts) : null;
  if (demo) return validateOutput(demo.output, opts.zodSchema, opts.label);
  const client = deps.client ?? getGenAI();
  const model = deps.model ?? readGeminiEnv().model;
  const sleep = deps.sleep ?? defaultSleep;
  const random = deps.random ?? Math.random;
  const now = deps.now ?? Date.now;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const remaining = () => (opts.deadlineAt === undefined ? Number.POSITIVE_INFINITY : opts.deadlineAt - now());

  for (let attempt = 0; ; attempt++) {
    const left = remaining();
    if (left < MIN_ATTEMPT_MS) throw new AiError("AI_TIMEOUT", "request time budget exhausted", true);

    let failure: AiError;
    try {
      const response = await callOnce(client, model, opts, Math.min(timeoutMs, left));
      return validateOutput(extractJsonPayload(response), opts.zodSchema, opts.label);
    } catch (err) {
      failure = classifyGeminiError(err);
    }

    const delay = backoffDelayMs(attempt, random);
    const willRetry = failure.retryable && attempt < maxRetries && remaining() - delay >= MIN_ATTEMPT_MS;
    // The caller answers the user (per-file error or AI error response): degraded, not an alert.
    log.warn("ai.gemini.attempt_failed", { label: opts.label, attempt: attempt + 1, status: failure.status, retrying: willRetry }, failure);
    if (!willRetry) throw failure;
    await sleep(delay);
  }
}
