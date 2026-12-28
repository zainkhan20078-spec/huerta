import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEVICE_COOKIE, signDeviceToken, verifyDeviceToken } from "@/lib/auth/device-token";
import { decideLogin, LOGIN_MESSAGES, type LoginFacts } from "@/lib/auth/login-decision";
import { SESSION_COOKIE, signSessionToken, verifySessionToken } from "@/lib/auth/session-token";
import { cookieJar, requestEvents, requestHeaders, resetRequest, TEST_AUTH_SECRET } from "../support/session";

type RpcResult = { data: unknown; error: { message: string } | null };

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("next/headers", async () => (await import("../support/session")).nextHeadersMock());
vi.mock("@/lib/supabase/server", () => ({ getServiceClient: () => ({ rpc: mocks.rpc }) }));

const { loginWithPin } = await import("@/app/login/actions");

const SECRET = TEST_AUTH_SECRET;
const OWNER_PIN = "2468";
const STAFF_PIN = "1357";
const WRONG_PIN = "0000";
const DEVICE_ID = "6f1c2b8e-4d3a-4f5e-9a7b-1c2d3e4f5a6b";

const ok = (id: number): RpcResult => ({ data: { attempt_id: id, locked: null }, error: null });
const locked = (lock: "client" | "global"): RpcResult => ({ data: { attempt_id: null, locked: lock }, error: null });
const rpcError: RpcResult = { data: null, error: { message: "connection refused" } };

/** Scripts begin_pin_attempt answers (in order) and the mark_pin_attempt_succeeded answer. */
function limiter(begin: RpcResult[], mark: RpcResult = { data: null, error: null }) {
  const queue = [...begin];
  mocks.rpc.mockImplementation(async (fn: string) => {
    requestEvents.push(`rpc:${fn}`);
    if (fn === "begin_pin_attempt") return queue.shift() ?? rpcError;
    if (fn === "mark_pin_attempt_succeeded") return mark;
    return { data: null, error: { message: `unexpected rpc ${fn}` } };
  });
}

function rpcCalls(fn: string): Record<string, unknown>[] {
  return mocks.rpc.mock.calls.filter((c) => c[0] === fn).map((c) => c[1] as Record<string, unknown>);
}

async function sessionCookie() {
  return verifySessionToken(cookieJar.get(SESSION_COOKIE)?.value, SECRET);
}

async function deviceCookie() {
  return verifyDeviceToken(cookieJar.get(DEVICE_COOKIE)?.value, SECRET);
}

async function trustDevice(scope: "owner" | "staff") {
  const { token } = await signDeviceToken({ deviceId: DEVICE_ID, scope }, SECRET);
  cookieJar.set(DEVICE_COOKIE, { value: token });
}

function fromIp(ip: string): void {
  requestHeaders.set("x-forwarded-for", `${ip}, 10.0.0.1`);
}

beforeEach(() => {
  resetRequest();
  fromIp("203.0.113.7");
  mocks.rpc.mockReset();
  vi.stubEnv("OWNER_PIN", OWNER_PIN);
  vi.stubEnv("STAFF_PIN", STAFF_PIN);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("loginWithPin: race-free lockout (begin_pin_attempt / mark_pin_attempt_succeeded)", () => {
  it("rejects malformed input before touching the database", async () => {
    expect(await loginWithPin({ pin: "12a4", next: null })).toEqual({
      ok: false,
      error: { code: "VALIDATION_ERROR", message: "Introduce 4 dígitos.", fieldErrors: { pin: ["Introduce 4 dígitos."] } },
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("reserves the attempt first, marks it succeeded, and only then issues the cookies", async () => {
    limiter([ok(41)]);
    const res = await loginWithPin({ pin: OWNER_PIN, next: null });
    expect(res).toEqual({ ok: true, data: { redirectTo: "/admin" } });
    expect(requestEvents).toEqual(["rpc:begin_pin_attempt", "rpc:mark_pin_attempt_succeeded", `cookie:${SESSION_COOKIE}`, `cookie:${DEVICE_COOKIE}`]);
    expect(rpcCalls("mark_pin_attempt_succeeded")).toEqual([{ p_attempt_id: 41 }]);
    expect(await sessionCookie()).toMatchObject({ role: "owner" });
  });

  it("keys an anonymous client by an HMAC of its IP (never the raw IP) and does not trust it", async () => {
    limiter([ok(1), ok(2), ok(3)]);
    await loginWithPin({ pin: WRONG_PIN, next: null });
    await loginWithPin({ pin: WRONG_PIN, next: null });
    fromIp("198.51.100.9");
    await loginWithPin({ pin: WRONG_PIN, next: null });
    const [a, b, c] = rpcCalls("begin_pin_attempt");
    expect(a).toEqual({ p_client_key: expect.stringMatching(/^[0-9a-f]{32}$/), p_trusted: false });
    expect(a.p_client_key).toBe(b.p_client_key);
    expect(c.p_client_key).not.toBe(a.p_client_key);
    expect(String(a.p_client_key)).not.toContain("203.0.113.7");
  });

  it("records a wrong PIN only through the provisional row: no mark, no extra insert, no cookie", async () => {
    limiter([ok(7)]);
    expect(await loginWithPin({ pin: WRONG_PIN, next: "/pos/1" })).toEqual({ ok: false, error: { code: "WRONG_PIN", message: "PIN incorrecto." } });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(cookieJar.size).toBe(0);
  });

  it("fails closed when begin_pin_attempt errors, even for the right PIN, and logs it once with its cause", async () => {
    limiter([rpcError]);
    const res = await loginWithPin({ pin: OWNER_PIN, next: null });
    expect(res).toEqual({ ok: false, error: { code: "UNAVAILABLE", message: LOGIN_MESSAGES.unavailable } });
    expect(vi.mocked(console.error)).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(vi.mocked(console.error).mock.calls[0][0]))).toMatchObject({
      level: "error",
      event: "action.failed",
      action: "login",
      code: "UNAVAILABLE",
      err: { name: "AppError", code: "UNAVAILABLE", cause: { name: "DbError", message: "rpc:begin_pin_attempt: connection refused" } },
    });
    expect(rpcCalls("mark_pin_attempt_succeeded")).toEqual([]);
    expect(cookieJar.size).toBe(0);
  });

  it.each([
    ["no attempt and no lock", { attempt_id: null, locked: null }],
    ["an attempt and a lock", { attempt_id: 3, locked: "client" }],
    ["an unknown lock", { attempt_id: null, locked: "forever" }],
    ["a string id", { attempt_id: "3", locked: null }],
    ["null", null],
  ])("fails closed when begin_pin_attempt returns %s", async (_label, data) => {
    limiter([{ data, error: null }]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: null })).toMatchObject({ ok: false, error: { code: "UNAVAILABLE" } });
    expect(cookieJar.size).toBe(0);
  });

  it("fails closed when mark_pin_attempt_succeeded errors: no session is issued", async () => {
    limiter([ok(9)], rpcError);
    expect(await loginWithPin({ pin: OWNER_PIN, next: null })).toMatchObject({ ok: false, error: { code: "UNAVAILABLE" } });
    expect(cookieJar.size).toBe(0);
  });

  it("answers LOCKED for a client lock (15 minutes) before comparing the PIN", async () => {
    limiter([locked("client")]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: null })).toEqual({ ok: false, error: { code: "LOCKED", message: "Demasiados intentos. Espera 15 minutos." } });
    expect(rpcCalls("mark_pin_attempt_succeeded")).toEqual([]);
    expect(cookieJar.size).toBe(0);
  });

  it("answers LOCKED for the global lock without promising 15 minutes", async () => {
    limiter([locked("global")]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: null })).toEqual({ ok: false, error: { code: "LOCKED", message: LOGIN_MESSAGES.lockedGlobal } });
    expect(LOGIN_MESSAGES.lockedGlobal).not.toMatch(/15 minutos/);
    expect(cookieJar.size).toBe(0);
  });

  it("returns NOT_CONFIGURED when the PINs are missing", async () => {
    vi.stubEnv("OWNER_PIN", "");
    limiter([ok(1)]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: null })).toEqual({
      ok: false,
      error: { code: "NOT_CONFIGURED", message: "Servicio no configurado. Revisa las variables de entorno." },
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("loginWithPin: sessions", () => {
  it("OWNER_PIN opened from a till mints a staff session for that till only", async () => {
    limiter([ok(1)]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: "/pos/2" })).toEqual({ ok: true, data: { redirectTo: "/pos/2" } });
    expect(await sessionCookie()).toMatchObject({ role: "staff", shopId: 2 });
    expect(await deviceCookie()).toMatchObject({ scope: "staff" });
  });

  it("OWNER_PIN for an admin page mints an owner session and keeps the destination", async () => {
    limiter([ok(1)]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: "/admin/unloading" })).toEqual({ ok: true, data: { redirectTo: "/admin/unloading" } });
    expect(await sessionCookie()).toMatchObject({ role: "owner" });
    expect(await deviceCookie()).toMatchObject({ scope: "owner" });
  });

  it("OWNER_PIN with an unsafe next falls back to /admin", async () => {
    limiter([ok(1)]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: "//evil.example/pos/1" })).toEqual({ ok: true, data: { redirectTo: "/admin" } });
    expect(await sessionCookie()).toMatchObject({ role: "owner" });
  });

  it("STAFF_PIN pairs the till in next", async () => {
    limiter([ok(5)]);
    expect(await loginWithPin({ pin: STAFF_PIN, next: "/pos/3" })).toEqual({ ok: true, data: { redirectTo: "/pos/3" } });
    expect(await sessionCookie()).toMatchObject({ role: "staff", shopId: 3 });
    expect(rpcCalls("mark_pin_attempt_succeeded")).toEqual([{ p_attempt_id: 5 }]);
  });

  it("STAFF_PIN without a till: CHOOSE_SHOP, counted as a success, no session", async () => {
    limiter([ok(6)]);
    expect(await loginWithPin({ pin: STAFF_PIN, next: "/admin" })).toEqual({ ok: false, error: { code: "CHOOSE_SHOP", message: LOGIN_MESSAGES.chooseShop } });
    expect(rpcCalls("mark_pin_attempt_succeeded")).toEqual([{ p_attempt_id: 6 }]);
    expect(cookieJar.size).toBe(0);
  });

  it("STAFF_PIN without a till fails closed if the success cannot be recorded", async () => {
    limiter([ok(6)], rpcError);
    expect(await loginWithPin({ pin: STAFF_PIN, next: null })).toMatchObject({ ok: false, error: { code: "UNAVAILABLE" } });
  });

});

describe("loginWithPin: trusted device", () => {
  it("issues a 180-day httpOnly, lax, path=/ device cookie with a random id after a login", async () => {
    limiter([ok(1)]);
    await loginWithPin({ pin: OWNER_PIN, next: null });
    const cookie = cookieJar.get(DEVICE_COOKIE);
    expect(cookie?.options).toEqual({ httpOnly: true, secure: false, sameSite: "lax", path: "/", maxAge: 180 * 24 * 60 * 60 });
    const device = await deviceCookie();
    expect(device?.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(device?.scope).toBe("owner");
  });

  it("marks the device cookie secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    limiter([ok(1)]);
    await loginWithPin({ pin: OWNER_PIN, next: null });
    expect(cookieJar.get(DEVICE_COOKIE)?.options?.secure).toBe(true);
    expect(cookieJar.get(SESSION_COOKIE)?.options?.secure).toBe(true);
  });

  it("an owner device skips the global cap with its own per-device key, and keeps its id", async () => {
    await trustDevice("owner");
    limiter([ok(11), ok(12)]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: null })).toEqual({ ok: true, data: { redirectTo: "/admin" } });
    fromIp("198.51.100.9"); // the owner's phone changed network
    await loginWithPin({ pin: OWNER_PIN, next: null });
    const [first, second] = rpcCalls("begin_pin_attempt");
    expect(first).toEqual({ p_client_key: expect.stringMatching(/^[0-9a-f]{32}$/), p_trusted: true });
    expect(second.p_client_key).toBe(first.p_client_key);
    expect(await deviceCookie()).toMatchObject({ deviceId: DEVICE_ID, scope: "owner" });
  });

  it("the per-device key differs from the IP key of the same network", async () => {
    limiter([ok(1), ok(2)]);
    await loginWithPin({ pin: WRONG_PIN, next: null });
    await trustDevice("owner");
    await loginWithPin({ pin: WRONG_PIN, next: null });
    const [anon, trusted] = rpcCalls("begin_pin_attempt");
    expect(trusted.p_client_key).not.toBe(anon.p_client_key);
  });

  it("a trusted device is still subject to the per-client lock", async () => {
    await trustDevice("owner");
    limiter([locked("client")]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: null })).toMatchObject({ ok: false, error: { code: "LOCKED", message: "Demasiados intentos. Espera 15 minutos." } });
    expect(cookieJar.get(DEVICE_COOKIE)?.value).toBeDefined(); // untouched
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
  });

  it("a staff device is not trusted while there is no global lock, and the owner can still log in on it", async () => {
    await trustDevice("staff");
    limiter([ok(21)]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: "/admin" })).toEqual({ ok: true, data: { redirectTo: "/admin" } });
    expect(rpcCalls("begin_pin_attempt")).toEqual([{ p_client_key: expect.stringMatching(/^[0-9a-f]{32}$/), p_trusted: false }]);
    expect(await deviceCookie()).toMatchObject({ deviceId: DEVICE_ID, scope: "owner" });
  });

  it("during a global lock a staff device can re-pair its till with STAFF_PIN", async () => {
    await trustDevice("staff");
    limiter([locked("global"), ok(31)]);
    expect(await loginWithPin({ pin: STAFF_PIN, next: "/pos/1" })).toEqual({ ok: true, data: { redirectTo: "/pos/1" } });
    const calls = rpcCalls("begin_pin_attempt");
    expect(calls.map((c) => c.p_trusted)).toEqual([false, true]);
    expect(calls[1].p_client_key).toBe(calls[0].p_client_key);
    expect(rpcCalls("mark_pin_attempt_succeeded")).toEqual([{ p_attempt_id: 31 }]);
    expect(await sessionCookie()).toMatchObject({ role: "staff", shopId: 1 });
  });

  it("during a global lock a staff device gets the same answer for OWNER_PIN and a wrong PIN (no oracle)", async () => {
    await trustDevice("staff");
    limiter([locked("global"), ok(32)]);
    const owner = await loginWithPin({ pin: OWNER_PIN, next: "/admin" });
    limiter([locked("global"), ok(33)]);
    const wrong = await loginWithPin({ pin: WRONG_PIN, next: "/admin" });
    expect(owner).toEqual(wrong);
    expect(owner).toEqual({ ok: false, error: { code: "LOCKED", message: LOGIN_MESSAGES.lockedStaffPinOnly } });
    expect(rpcCalls("mark_pin_attempt_succeeded")).toEqual([]);
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
  });

  it("during a global lock OWNER_PIN on a staff device does not even unlock the till", async () => {
    await trustDevice("staff");
    limiter([locked("global"), ok(34)]);
    expect(await loginWithPin({ pin: OWNER_PIN, next: "/pos/2" })).toMatchObject({ ok: false, error: { code: "LOCKED" } });
    expect(cookieJar.has(SESSION_COOKIE)).toBe(false);
  });

  it("ignores a tampered device cookie or a session token in its place (IP key, not trusted)", async () => {
    const { token } = await signDeviceToken({ deviceId: DEVICE_ID, scope: "owner" }, `${SECRET}-other`);
    cookieJar.set(DEVICE_COOKIE, { value: token });
    limiter([ok(1), ok(2), ok(3)]);
    await loginWithPin({ pin: WRONG_PIN, next: null });
    const session = await signSessionToken({ role: "owner" }, SECRET);
    cookieJar.set(DEVICE_COOKIE, { value: session.token });
    await loginWithPin({ pin: WRONG_PIN, next: null });
    cookieJar.delete(DEVICE_COOKIE);
    await loginWithPin({ pin: WRONG_PIN, next: null });
    const [forged, swapped, anon] = rpcCalls("begin_pin_attempt");
    expect(forged).toEqual(anon);
    expect(swapped).toEqual(anon);
    expect(anon.p_trusted).toBe(false);
  });
});

describe("decideLogin (the PIN policy, every branch)", () => {
  const facts = (overrides: Partial<LoginFacts>): LoginFacts => ({ matchesOwner: false, matchesStaff: false, next: null, staffPinOnly: false, ...overrides });

  it("grant: OWNER_PIN outside a till is an owner session, to next or /admin", () => {
    expect(decideLogin(facts({ matchesOwner: true }))).toEqual({ kind: "grant", session: { role: "owner" }, redirectTo: "/admin" });
    expect(decideLogin(facts({ matchesOwner: true, next: "/admin/unloading" }))).toEqual({ kind: "grant", session: { role: "owner" }, redirectTo: "/admin/unloading" });
  });

  it("grant: OWNER_PIN on a till is a staff session for that till only", () => {
    expect(decideLogin(facts({ matchesOwner: true, next: "/pos/2" }))).toEqual({ kind: "grant", session: { role: "staff", shopId: 2 }, redirectTo: "/pos/2" });
  });

  it("grant: STAFF_PIN on a till pairs that till", () => {
    expect(decideLogin(facts({ matchesStaff: true, next: "/pos/3" }))).toEqual({ kind: "grant", session: { role: "staff", shopId: 3 }, redirectTo: "/pos/3" });
    expect(decideLogin(facts({ matchesStaff: true, next: "/pos/1", staffPinOnly: true }))).toEqual({
      kind: "grant",
      session: { role: "staff", shopId: 1 },
      redirectTo: "/pos/1",
    });
  });

  it("choose_shop: STAFF_PIN without a till", () => {
    expect(decideLogin(facts({ matchesStaff: true }))).toEqual({ kind: "choose_shop" });
    expect(decideLogin(facts({ matchesStaff: true, next: "/admin" }))).toEqual({ kind: "choose_shop" });
  });

  it("wrong_pin: neither PIN", () => {
    expect(decideLogin(facts({ next: "/pos/1" }))).toEqual({ kind: "wrong_pin" });
  });

  it("staff_pin_only: during a global lockout on a staff till, OWNER_PIN and a wrong PIN get the same answer", () => {
    expect(decideLogin(facts({ staffPinOnly: true, matchesOwner: true, next: "/pos/2" }))).toEqual({ kind: "staff_pin_only" });
    expect(decideLogin(facts({ staffPinOnly: true }))).toEqual({ kind: "staff_pin_only" });
  });
});
