import { ApiError, type GenerateContentParameters } from "@google/genai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mapWithConcurrency } from "@/lib/ai/concurrency";
import { AiError } from "@/lib/ai/errors";
import {
  backoffDelayMs,
  classifyGeminiError,
  extractJsonPayload,
  generateStructured,
  getGenAI,
  type GenAIClientLike,
  type GenAIResponseLike,
} from "@/lib/ai/gemini";
import { objectSchema } from "@/lib/ai/gemini-schema";

const Schema = z.object({ count: z.number().int() });
const JSON_SCHEMA = objectSchema({ count: { type: "integer" } });

const ok = (text: string): GenAIResponseLike => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }] });

function fakeClient(...steps: Array<GenAIResponseLike | Error | "hang">) {
  const calls: GenerateContentParameters[] = [];
  let i = 0;
  const client: GenAIClientLike = {
    models: {
      generateContent: (params) => {
        calls.push(params);
        const step = steps[Math.min(i++, steps.length - 1)];
        if (step === "hang") return new Promise<GenAIResponseLike>(() => undefined);
        return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
      },
    },
  };
  return { client, calls };
}

const baseOptions = {
  label: "test",
  parts: [{ text: "count the crates" }],
  jsonSchema: JSON_SCHEMA,
  zodSchema: Schema,
  systemInstruction: "You count crates.",
};

async function expectAiError(promise: Promise<unknown>, code: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AiError);
  expect(err instanceof AiError && err.code).toBe(code);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("extractJsonPayload", () => {
  it("parses the first candidate's text, skipping thought parts and code fences", () => {
    expect(extractJsonPayload(ok('{"count":3}'))).toEqual({ count: 3 });
    expect(
      extractJsonPayload({
        candidates: [{ content: { parts: [{ text: "thinking…", thought: true }, { text: '```json\n{"count":4}\n```' }] }, finishReason: "STOP" }],
      }),
    ).toEqual({ count: 4 });
  });

  it("maps blocked prompts and safety stops to AI_BLOCKED", () => {
    expect(() => extractJsonPayload({ promptFeedback: { blockReason: "SAFETY" } })).toThrow(expect.objectContaining({ code: "AI_BLOCKED" }));
    expect(() => extractJsonPayload({ candidates: [{ finishReason: "PROHIBITED_CONTENT" }] })).toThrow(expect.objectContaining({ code: "AI_BLOCKED" }));
  });

  it("maps empty candidates, truncation, empty and non-JSON text to AI_BAD_OUTPUT", () => {
    for (const response of [
      { candidates: [] },
      {},
      { candidates: [{ content: { parts: [{ text: '{"count":' }] }, finishReason: "MAX_TOKENS" }] },
      ok("   "),
      ok("Sorry, I cannot read this."),
    ] satisfies GenAIResponseLike[]) {
      expect(() => extractJsonPayload(response)).toThrow(expect.objectContaining({ code: "AI_BAD_OUTPUT" }));
    }
  });
});

describe("classifyGeminiError", () => {
  it.each([
    [429, "AI_RATE_LIMITED", true],
    [500, "AI_UNAVAILABLE", true],
    [503, "AI_UNAVAILABLE", true],
    [504, "AI_TIMEOUT", true],
    [502, "AI_UNAVAILABLE", false],
    [403, "AI_NOT_CONFIGURED", false],
    [404, "AI_NOT_CONFIGURED", false],
  ])("HTTP %i -> %s (retryable %s)", (status, code, retryable) => {
    const err = classifyGeminiError(new ApiError({ message: "{}", status }));
    expect(err.code).toBe(code);
    expect(err.retryable).toBe(retryable);
    expect(err.status).toBe(status);
  });

  it("distinguishes a rejected API key from bad input on HTTP 400", () => {
    expect(classifyGeminiError(new ApiError({ message: '{"error":{"message":"API key not valid."}}', status: 400 })).code).toBe("AI_NOT_CONFIGURED");
    expect(classifyGeminiError(new ApiError({ message: '{"error":{"message":"Unable to process input image."}}', status: 400 })).code).toBe(
      "AI_INVALID_INPUT",
    );
  });

  it("maps aborts to retryable timeouts and anything else to AI_UNAVAILABLE", () => {
    expect(classifyGeminiError(new DOMException("aborted", "AbortError"))).toMatchObject({ code: "AI_TIMEOUT", retryable: true });
    expect(classifyGeminiError(new TypeError("fetch failed"))).toMatchObject({ code: "AI_UNAVAILABLE", retryable: false });
    const original = new AiError("AI_BLOCKED", "x");
    expect(classifyGeminiError(original)).toBe(original);
  });
});

describe("backoffDelayMs", () => {
  it("grows exponentially with 50–100 % jitter and a cap", () => {
    expect(backoffDelayMs(0, () => 0)).toBe(500);
    expect(backoffDelayMs(0, () => 1)).toBe(1000);
    expect(backoffDelayMs(1, () => 0.5)).toBe(1500);
    expect(backoffDelayMs(10, () => 1)).toBe(8000);
  });
});

describe("generateStructured", () => {
  /** Failed attempts are logged at warn (the caller still answers the user). */
  const silenceLogs = () => vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const logged = (warn: ReturnType<typeof silenceLogs>) => warn.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);

  it("sends a strict JSON-schema request and returns the validated object", async () => {
    const { client, calls } = fakeClient(ok('{"count":7}'));
    const result = await generateStructured({ ...baseOptions, thinkingBudget: 256, maxOutputTokens: 100 }, { client, model: "gemini-2.5-flash" });
    expect(result).toEqual({ count: 7 });
    expect(calls).toHaveLength(1);
    const { model, config } = calls[0];
    expect(model).toBe("gemini-2.5-flash");
    expect(config?.responseMimeType).toBe("application/json");
    expect(config?.responseJsonSchema).toBe(JSON_SCHEMA);
    expect(config?.systemInstruction).toBe("You count crates.");
    expect(config?.temperature).toBe(0);
    expect(config?.thinkingConfig).toEqual({ thinkingBudget: 256 });
    expect(config?.maxOutputTokens).toBe(100);
    expect(config?.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it("retries 429/503 with backoff and then succeeds", async () => {
    const warn = silenceLogs();
    const { client, calls } = fakeClient(new ApiError({ message: "{}", status: 429 }), new ApiError({ message: "{}", status: 503 }), ok('{"count":1}'));
    const sleeps: number[] = [];
    const result = await generateStructured(baseOptions, { client, model: "m", random: () => 0, sleep: async (ms) => void sleeps.push(ms) });
    expect(result).toEqual({ count: 1 });
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1000]);
    expect(logged(warn)).toEqual([
      { level: "warn", event: "ai.gemini.attempt_failed", label: "test", attempt: 1, status: 429, retrying: true, err: { name: "AiError", message: "Gemini HTTP 429", code: "AI_RATE_LIMITED" } },
      { level: "warn", event: "ai.gemini.attempt_failed", label: "test", attempt: 2, status: 503, retrying: true, err: { name: "AiError", message: "Gemini HTTP 503", code: "AI_UNAVAILABLE" } },
    ]);
  });

  it("gives up after 2 retries", async () => {
    silenceLogs();
    const { client, calls } = fakeClient(new ApiError({ message: "{}", status: 429 }));
    await expectAiError(generateStructured(baseOptions, { client, model: "m", sleep: async () => undefined }), "AI_RATE_LIMITED");
    expect(calls).toHaveLength(3);
  });

  it("does not retry non-retryable failures or bad output", async () => {
    const warn = silenceLogs();
    const bad = fakeClient(new ApiError({ message: "{}", status: 400 }));
    await expectAiError(generateStructured(baseOptions, { client: bad.client, model: "m", sleep: async () => undefined }), "AI_INVALID_INPUT");
    expect(bad.calls).toHaveLength(1);

    const invalid = fakeClient(ok('{"count":"three"}'));
    await expectAiError(generateStructured(baseOptions, { client: invalid.client, model: "m", sleep: async () => undefined }), "AI_BAD_OUTPUT");
    expect(invalid.calls).toHaveLength(1);
    // The schema mismatch is summarised by path and code, never with the model output.
    expect(logged(warn).slice(-2)).toEqual([
      { level: "warn", event: "ai.gemini.output_invalid", label: "test", issues: "count:invalid_type" },
      expect.objectContaining({ event: "ai.gemini.attempt_failed", attempt: 1, retrying: false, err: expect.objectContaining({ code: "AI_BAD_OUTPUT" }) }),
    ]);
  });

  it("times out a hanging call and aborts its request", async () => {
    silenceLogs();
    const { client, calls } = fakeClient("hang");
    await expectAiError(generateStructured({ ...baseOptions, timeoutMs: 20, maxRetries: 0 }, { client, model: "m" }), "AI_TIMEOUT");
    expect(calls[0].config?.abortSignal?.aborted).toBe(true);
  });

  it("retries a timeout when the deadline allows it", async () => {
    silenceLogs();
    const { client, calls } = fakeClient("hang", ok('{"count":2}'));
    const result = await generateStructured({ ...baseOptions, timeoutMs: 20 }, { client, model: "m", sleep: async () => undefined });
    expect(result).toEqual({ count: 2 });
    expect(calls).toHaveLength(2);
  });

  it("never starts an attempt past the request deadline", async () => {
    const { client, calls } = fakeClient(ok('{"count":1}'));
    await expectAiError(generateStructured({ ...baseOptions, deadlineAt: 1_000 }, { client, model: "m", now: () => 0 }), "AI_TIMEOUT");
    expect(calls).toHaveLength(0);
  });

  it("does not retry when the backoff would overrun the deadline", async () => {
    silenceLogs();
    const { client, calls } = fakeClient(new ApiError({ message: "{}", status: 503 }), ok('{"count":1}'));
    await expectAiError(
      generateStructured({ ...baseOptions, deadlineAt: 4_500 }, { client, model: "m", now: () => 0, random: () => 1, sleep: async () => undefined }),
      "AI_UNAVAILABLE",
    );
    expect(calls).toHaveLength(1);
  });

  it("reports AI_NOT_CONFIGURED without an API key", () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    expect(() => getGenAI()).toThrow(expect.objectContaining({ code: "AI_NOT_CONFIGURED" }));
  });
});

describe("mapWithConcurrency", () => {
  it("preserves order and never exceeds the limit", async () => {
    let active = 0;
    let peak = 0;
    const out = await mapWithConcurrency([5, 1, 4, 2, 3], 3, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, n * 2));
      active--;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(3);
  });

  it("rejects invalid limits", async () => {
    await expect(mapWithConcurrency([1], 0, async (n) => n)).rejects.toThrow(RangeError);
  });
});
