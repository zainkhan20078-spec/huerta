import { beforeEach, describe, expect, it } from "vitest";
import { expectRpcError, one, setupTestDb, value } from "./helpers";

const db = setupTestDb();

const start = (job: string, date: string) => value<boolean>(db(), "public.try_start_cron_run($1, $2::date)", [job, date]);
const finish = (job: string, date: string, status: string, details: unknown = null) =>
  db().query("select public.finish_cron_run($1, $2::date, $3, $4::jsonb)", [job, date, status, details === null ? null : JSON.stringify(details)]);

describe("cron run claims", () => {
  it("lets exactly one caller own a job per day", async () => {
    expect(await start("nightly-report", "2026-12-16")).toBe(true);
    expect(await start("nightly-report", "2026-12-16")).toBe(false);
    expect(await start("nightly-report", "2026-12-17")).toBe(true);
    expect(await start("morning-forecast", "2026-12-16")).toBe(true);

    await finish("nightly-report", "2026-12-16", "succeeded", { sent: true });
    const row = await one<{ status: string; finished: boolean; details: unknown }>(
      db(),
      "select status, finished_at is not null as finished, details from public.cron_runs where job_name = 'nightly-report' and run_date = '2026-12-16'",
    );
    expect(row).toEqual({ status: "succeeded", finished: true, details: { sent: true } });
    expect(await start("nightly-report", "2026-12-16")).toBe(false);
  });

  it("allows a same-day retry after a failure or a crashed (stale) run", async () => {
    expect(await start("retry-job", "2026-12-16")).toBe(true);
    await finish("retry-job", "2026-12-16", "failed", { error: "telegram 502" });
    expect(await start("retry-job", "2026-12-16")).toBe(true);
    const reset = await one<{ status: string; finished: boolean; details: unknown }>(
      db(),
      "select status, finished_at is not null as finished, details from public.cron_runs where job_name = 'retry-job'",
    );
    expect(reset).toEqual({ status: "running", finished: false, details: null });

    expect(await start("retry-job", "2026-12-16")).toBe(false);
    await db().query("update public.cron_runs set started_at = now() - interval '31 minutes' where job_name = 'retry-job'");
    expect(await start("retry-job", "2026-12-16")).toBe(true);
  });

  it("finish_cron_run upserts and validates", async () => {
    await finish("manual-job", "2026-12-01", "skipped");
    expect(await value<string>(db(), "(select status from public.cron_runs where job_name = 'manual-job')")).toBe("skipped");
    await expectRpcError(finish("manual-job", "2026-12-01", "running"), "INVALID_PAYLOAD");
    await expectRpcError(finish("manual-job", "2026-12-01", "  "), "INVALID_PAYLOAD");
    await expectRpcError(start("", "2026-12-01"), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.try_start_cron_run('x', null)"), "INVALID_PAYLOAD");
  });
});

describe("claim_webhook_event", () => {
  it("returns true only the first time an event id is seen per source", async () => {
    const claim = (source: string, id: string) => value<boolean>(db(), "public.claim_webhook_event($1, $2)", [source, id]);
    expect(await claim("telegram", "update:1")).toBe(true);
    expect(await claim("telegram", "update:1")).toBe(false);
    expect(await claim("twilio", "update:1")).toBe(true);
    await expectRpcError(claim("telegram", ""), "INVALID_PAYLOAD");
  });

  it("prunes events older than 30 days", async () => {
    await db().query("insert into public.webhook_events (source, event_id, received_at) values ('telegram', 'old', now() - interval '31 days')");
    await value(db(), "public.claim_webhook_event('telegram', 'fresh')");
    expect(await value<number>(db(), "(select count(*)::int from public.webhook_events where event_id = 'old')")).toBe(0);
  });
});

describe("begin_pin_attempt / mark_pin_attempt_succeeded (race-free lockout)", () => {
  interface Begin {
    attempt_id: number | null;
    locked: "client" | "global" | null;
  }
  const begin = (key: string, trusted?: boolean) =>
    trusted === undefined
      ? value<Begin>(db(), "public.begin_pin_attempt($1)", [key])
      : value<Begin>(db(), "public.begin_pin_attempt($1, $2)", [key, trusted]);
  const succeed = (id: number | null) => db().query("select public.mark_pin_attempt_succeeded($1::bigint)", [id]);
  /** Failed or still provisional attempts in begin_pin_attempt's windows: this client's 15 minutes, everyone's 60. */
  const counts = (key: string) =>
    one<{ client_failures: number; global_failures: number }>(
      db(),
      `select (count(*) filter (where client_key = $1 and created_at > now() - interval '15 minutes'))::int as client_failures,
              count(*)::int as global_failures
         from public.auth_pin_attempts
        where not succeeded and created_at > now() - interval '60 minutes'`,
      [key],
    );
  const attempts = (key: string) =>
    value<number>(db(), "(select count(*)::int from public.auth_pin_attempts where client_key = $1)", [key]);
  /** `n` failed attempts from distinct clients, `minutesAgo` minutes old. */
  const failures = (n: number, minutesAgo: number, prefix: string) =>
    db().query(
      `insert into public.auth_pin_attempts (client_key, succeeded, created_at)
       select $3 || g, false, now() - make_interval(mins => $2) from generate_series(1, $1) g`,
      [n, minutesAgo, prefix],
    );

  beforeEach(async () => {
    await db().query("delete from public.auth_pin_attempts");
  });

  it("records every attempt as a provisional FAILURE that already counts", async () => {
    const res = await begin("pin-a");
    expect(res).toEqual({ attempt_id: expect.any(Number), locked: null });
    expect(
      await one(db(), "select client_key, succeeded from public.auth_pin_attempts where id = $1", [res.attempt_id]),
    ).toEqual({ client_key: "pin-a", succeeded: false });
    expect(await counts("pin-a")).toEqual({ client_failures: 1, global_failures: 1 });

    await succeed(res.attempt_id);
    await succeed(res.attempt_id); // idempotent
    expect(await value<boolean>(db(), "(select succeeded from public.auth_pin_attempts where id = $1)", [res.attempt_id])).toBe(true);
    expect(await counts("pin-a")).toEqual({ client_failures: 0, global_failures: 0 });
  });

  it("locks a client at 5 failures in 15 minutes (older ones and successes do not count), trusted or not", async () => {
    await db().query(
      `insert into public.auth_pin_attempts (client_key, succeeded, created_at) values
         ('pin-b', false, now() - interval '16 minutes'), ('pin-b', false, now() - interval '50 minutes'),
         ('pin-b', true, now() - interval '1 minute')`,
    );
    const ids: (number | null)[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await begin("pin-b");
      expect(res.locked).toBeNull();
      ids.push(res.attempt_id);
    }
    expect(await begin("pin-b")).toEqual({ attempt_id: null, locked: "client" });
    expect(await begin("pin-b", true)).toEqual({ attempt_id: null, locked: "client" });
    expect(await attempts("pin-b")).toBe(8); // locked calls write nothing
    expect((await begin("pin-other")).locked).toBeNull(); // other clients are unaffected

    // A correct PIN within the window frees one slot.
    await succeed(ids[0]);
    expect((await begin("pin-b")).locked).toBeNull();
    expect((await begin("pin-b")).locked).toBe("client");
  });

  it("locks everyone at 50 failures in 60 minutes, except trusted devices", async () => {
    await failures(48, 30, "spray-");
    await failures(20, 61, "old-"); // outside the hour
    await db().query("insert into public.auth_pin_attempts (client_key, succeeded) select 'ok-' || g, true from generate_series(1, 5) g");

    expect((await begin("pin-c")).locked).toBeNull(); // 48 -> 49
    expect((await begin("pin-d", false)).locked).toBeNull(); // 49 -> 50
    expect(await begin("pin-e")).toEqual({ attempt_id: null, locked: "global" });
    expect(await begin("pin-e", false)).toEqual({ attempt_id: null, locked: "global" });
    expect(await counts("pin-e")).toEqual({ client_failures: 0, global_failures: 50 });

    // The owner's trusted device still gets an attempt (and it counts as a provisional failure)...
    const trusted = await begin("pin-owner", true);
    expect(trusted).toEqual({ attempt_id: expect.any(Number), locked: null });
    expect((await counts("pin-owner")).global_failures).toBe(51);
    // ...and a correct PIN removes it from the counts.
    await succeed(trusted.attempt_id);
    expect((await counts("pin-owner")).global_failures).toBe(50);
  });

  it("serialises attempts with a transaction-scoped advisory lock on hashtext('auth_pin_attempts')", async () => {
    const lockHeld = `exists (
      select 1 from pg_locks
       where locktype = 'advisory' and granted and pid = pg_backend_pid() and objsubid = 1
         and objid::bigint = (hashtext('auth_pin_attempts')::bigint & 4294967295)
         and classid::bigint = ((hashtext('auth_pin_attempts')::bigint >> 32) & 4294967295))`;
    const inside = await db().transaction(async (tx) => {
      await tx.query("select public.begin_pin_attempt('pin-lock')");
      return value<boolean>(tx, lockHeld);
    });
    expect(inside).toBe(true);
    expect(await value<boolean>(db(), lockHeld)).toBe(false); // released at commit
  });

  it("prunes attempts older than 7 days and validates inputs", async () => {
    await db().query("insert into public.auth_pin_attempts (client_key, succeeded, created_at) values ('ancient', false, now() - interval '8 days')");
    await begin("pin-f");
    expect(await attempts("ancient")).toBe(0);

    await expectRpcError(begin("   "), "INVALID_PAYLOAD");
    await expectRpcError(value(db(), "public.begin_pin_attempt(null)"), "INVALID_PAYLOAD");
    await expectRpcError(begin("x".repeat(129)), "INVALID_PAYLOAD");
    await expectRpcError(succeed(null), "INVALID_PAYLOAD");
    await expectRpcError(succeed(987_654_321), "PIN_ATTEMPT_NOT_FOUND");
    // p_trusted null behaves like false.
    await failures(50, 1, "flood-");
    expect(await value<Begin>(db(), "public.begin_pin_attempt('pin-g', null)")).toEqual({ attempt_id: null, locked: "global" });
  });
});
