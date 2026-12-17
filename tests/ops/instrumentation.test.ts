import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestError, register } from "@/instrumentation";
import { ConfigError } from "@/lib/env";

/** Every variable a production deploy needs, valid (Telegram as the owner channel). */
const COMPLETE_ENV: Record<string, string> = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  AUTH_SECRET: "a".repeat(32),
  OWNER_PIN: "1234",
  STAFF_PIN: "5678",
  CRON_SECRET: "c".repeat(16),
  GEMINI_API_KEY: "gemini-key",
  BOT_PROVIDER: "telegram",
  TELEGRAM_BOT_TOKEN: "123:TOKEN",
  TELEGRAM_OWNER_CHAT_ID: "42",
  TELEGRAM_WEBHOOK_SECRET: "w".repeat(24),
};

/** The same variables, all unset: register() throws when it checks them. */
function stubEmptyEnv(): void {
  for (const name of Object.keys(COMPLETE_ENV)) vi.stubEnv(name, "");
}

function stubCompleteEnv(): void {
  for (const [name, value] of Object.entries(COMPLETE_ENV)) vi.stubEnv(name, value);
}

function stubServer(nodeEnv: string, phase: string, runtime = "nodejs"): void {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.stubEnv("NEXT_PHASE", phase);
  vi.stubEnv("NEXT_RUNTIME", runtime);
}

/** The ConfigError message register() rejects with ("" when it resolves). */
async function registerFailure(): Promise<string> {
  try {
    await register();
  } catch (err) {
    if (err instanceof ConfigError) return err.message;
    throw err;
  }
  return "";
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("register()", () => {
  it("does nothing during next build, so the build passes with no env", async () => {
    stubEmptyEnv();
    stubServer("production", "phase-production-build");
    await expect(register()).resolves.toBeUndefined();
  });

  it("does nothing in development (and demo mode)", async () => {
    stubEmptyEnv();
    vi.stubEnv("DEMO_MODE", "1");
    stubServer("development", "phase-development-server");
    await expect(register()).resolves.toBeUndefined();
  });

  it("does nothing in the edge runtime", async () => {
    stubEmptyEnv();
    stubServer("production", "phase-production-server", "edge");
    await expect(register()).resolves.toBeUndefined();
  });

  it("fails a production server start with one ConfigError listing every problem", async () => {
    stubEmptyEnv();
    stubServer("production", "phase-production-server");
    const failure = register();
    await expect(failure).rejects.toBeInstanceOf(ConfigError);
    await expect(failure).rejects.toThrow(/^Production environment is not valid:\n- \[supabase-public\][\s\S]*\[gemini\][\s\S]*\[telegram\]/);
  });

  it("names each missing variable as the deploy settings spell it", async () => {
    stubEmptyEnv();
    stubServer("production", "phase-production-server");
    const message = await registerFailure();
    // BOT_PROVIDER is the only one with a default (telegram).
    const required = Object.keys(COMPLETE_ENV).filter((name) => name !== "BOT_PROVIDER");
    for (const name of required) expect(message).toContain(`${name}: missing`);
  });

  it("never puts a variable's value in the error", async () => {
    stubCompleteEnv();
    vi.stubEnv("TELEGRAM_OWNER_CHAT_ID", "owner-chat-xyz");
    vi.stubEnv("AUTH_SECRET", "short-auth-secret");
    stubServer("production", "phase-production-server");
    const message = await registerFailure();
    expect(message).toContain("TELEGRAM_OWNER_CHAT_ID: must be a numeric chat id");
    expect(message).toContain("AUTH_SECRET: must be at least 32 characters");
    expect(message).not.toContain("owner-chat-xyz");
    expect(message).not.toContain("short-auth-secret");
  });

  it("lets a production server start with a complete environment", async () => {
    stubCompleteEnv();
    stubServer("production", "phase-production-server");
    await expect(register()).resolves.toBeUndefined();
  });
});

describe("onRequestError()", () => {
  it("logs one error line with the digest the error screens show", async () => {
    const err = Object.assign(new Error("relation does not exist"), { digest: "2846132709" });
    await onRequestError(
      err,
      { path: "/admin?tab=stock", method: "GET", headers: { cookie: "frt_session=secret" } },
      { routerKind: "App Router", routePath: "/admin", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined },
    );

    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(consoleError.mock.calls[0][0]))).toEqual({
      level: "error",
      event: "request.unhandled",
      digest: "2846132709",
      route_path: "/admin",
      route_type: "render",
      method: "GET",
      err: { name: "Error", message: "relation does not exist", code: null },
    });
  });

  it("logs digest null for an error without one", async () => {
    await onRequestError("boom", { path: "/api/x", method: "POST", headers: {} }, { routerKind: "App Router", routePath: "/api/x", routeType: "route", revalidateReason: undefined });

    expect(JSON.parse(String(consoleError.mock.calls[0][0]))).toMatchObject({ event: "request.unhandled", digest: null, route_type: "route", method: "POST" });
  });
});
