import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as nightlyReportRoute } from "@/app/api/cron/nightly-report/route";
import type { OwnerMessage, OwnerSendResult } from "@/lib/bot";
import { ConfigError } from "@/lib/env";
import { AppError, ValidationError } from "@/lib/errors";
import { DbError } from "@/lib/supabase/read";
import type { Json } from "@/lib/supabase/database.types";
import {
  createCronRunStore,
  isWithinRunWindow,
  parseCronQuery,
  readCronSecrets,
  runCronJob,
  type CronDeps,
  type CronJobDefinition,
  type CronRunStore,
} from "@/lib/reports/cron";
import { createFakeSupabase } from "./support/fakes";

const CRON = "cron-secret-0123456789";
const INTERNAL = "internal-secret-0123456789";

// 21:30 Madrid in winter (CET = UTC+1) and summer (CEST = UTC+2).
const WINTER_NIGHTLY = new Date("2026-12-16T20:30:00Z");
const SUMMER_NIGHTLY = new Date("2026-07-16T19:30:00Z");

function req(path: string, token: string | null = CRON): Request {
  return new Request(`https://frut.example.com${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("cron secrets", () => {
  it("CRON_SECRET is required; INTERNAL_API_SECRET is optional but never silently ignored when invalid", () => {
    vi.stubEnv("CRON_SECRET", "");
    expect(() => readCronSecrets()).toThrow(ConfigError);
    vi.stubEnv("CRON_SECRET", CRON);
    vi.stubEnv("INTERNAL_API_SECRET", "");
    expect(readCronSecrets()).toEqual({ cronSecret: CRON, internalSecret: null });
    vi.stubEnv("INTERNAL_API_SECRET", "short");
    expect(() => readCronSecrets()).toThrow(ConfigError);
  });
});

describe("cron routes (route() around runCronJob)", () => {
  it("503 NOT_CONFIGURED without CRON_SECRET, 401 without the bearer; both no-store", async () => {
    vi.stubEnv("CRON_SECRET", "");
    let res = await nightlyReportRoute(req("/api/cron/nightly-report"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "NOT_CONFIGURED", message: "Servicio no configurado. Revisa las variables de entorno." } });

    vi.stubEnv("CRON_SECRET", CRON);
    res = await nightlyReportRoute(req("/api/cron/nightly-report", "nope"));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: { code: "UNAUTHENTICATED", message: "No autorizado." } });
  });
});

describe("query parsing", () => {
  it("defaults to the Madrid date, not the UTC one", () => {
    // 23:30 UTC on the 16th is already 00:30 on the 17th in Madrid.
    expect(parseCronQuery(new URL("https://a/x"), new Date("2026-12-16T23:30:00Z"))).toEqual({ date: "2026-12-17", force: false, dryRun: false });
  });

  it("parses date, force and dry_run", () => {
    expect(parseCronQuery(new URL("https://a/x?date=2026-12-31&force=1&dry_run=true"), WINTER_NIGHTLY)).toEqual({ date: "2026-12-31", force: true, dryRun: true });
  });

  it("rejects invalid dates and flags with a 400 ValidationError", () => {
    for (const query of ["date=2026-02-30", "date=16/12/2026", "force=yes"]) {
      expect(() => parseCronQuery(new URL(`https://a/x?${query}`), WINTER_NIGHTLY), query).toThrow(ValidationError);
    }
  });
});

describe("DST hour guard (vercel.json schedules each job at two UTC times)", () => {
  it("nightly runs only at 21:xx Madrid", () => {
    expect(isWithinRunWindow("nightly-report", new Date("2026-12-16T19:30:00Z"))).toBe(false); // winter 20:30
    expect(isWithinRunWindow("nightly-report", WINTER_NIGHTLY)).toBe(true); // winter 21:30
    expect(isWithinRunWindow("nightly-report", SUMMER_NIGHTLY)).toBe(true); // summer 21:30
    expect(isWithinRunWindow("nightly-report", new Date("2026-07-16T20:30:00Z"))).toBe(false); // summer 22:30
  });

  it("morning forecast runs only at 04:xx Madrid", () => {
    expect(isWithinRunWindow("morning-forecast", new Date("2026-12-16T03:30:00Z"))).toBe(true); // winter 04:30
    expect(isWithinRunWindow("morning-forecast", new Date("2026-12-16T02:30:00Z"))).toBe(false); // winter 03:30
    expect(isWithinRunWindow("morning-forecast", new Date("2026-07-16T02:30:00Z"))).toBe(true); // summer 04:30
    expect(isWithinRunWindow("morning-forecast", new Date("2026-07-16T03:30:00Z"))).toBe(false); // summer 05:30
  });

  it("handles the DST switch days (last Sundays of March and October)", () => {
    expect(isWithinRunWindow("morning-forecast", new Date("2026-03-29T02:30:00Z"))).toBe(true); // CEST already
    expect(isWithinRunWindow("morning-forecast", new Date("2026-10-25T03:30:00Z"))).toBe(true); // CET again
  });
});

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

interface Harness {
  deps: CronDeps;
  store: CronRunStore & { started: string[]; finished: Array<{ status: string; details: Json }> };
  sent: OwnerMessage[];
  computed: string[];
}

function harness(opts: { now?: Date; claim?: boolean; delivery?: OwnerSendResult; computeError?: Error } = {}): Harness & { job: CronJobDefinition } {
  const started: string[] = [];
  const finished: Array<{ status: string; details: Json }> = [];
  const sent: OwnerMessage[] = [];
  const computed: string[] = [];
  const store = {
    started,
    finished,
    async tryStart(job: string, date: string) {
      started.push(`${job}@${date}`);
      return opts.claim ?? true;
    },
    async finish(_job: string, _date: string, status: string, details: Json) {
      finished.push({ status, details });
    },
  };
  const job: CronJobDefinition = {
    name: "nightly-report",
    async compute(date) {
      computed.push(date);
      if (opts.computeError) throw opts.computeError;
      return {
        payload: { report: { date, total: 1 } },
        message: { text: (style, locale) => `${style}/${locale}: Cierre ${date}` },
        summary: { products: 1 },
      };
    },
  };
  const deps: CronDeps = {
    now: () => opts.now ?? WINTER_NIGHTLY,
    secrets: () => ({ cronSecret: CRON, internalSecret: INTERNAL }),
    store: () => store,
    send: async (message) => {
      sent.push(message);
      return opts.delivery ?? { delivered: true, channel: "telegram", messageRef: "42:1" };
    },
    locale: () => "es",
  };
  return { deps, store, sent, computed, job };
}

async function body(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

describe("runCronJob", () => {
  it("accepts Bearer CRON_SECRET or Bearer INTERNAL_API_SECRET (any case), rejects anything else with 401", async () => {
    const h = harness();
    expect((await runCronJob(req("/api/cron/nightly-report", CRON), h.job, h.deps)).status).toBe(200);
    expect((await runCronJob(req("/api/cron/nightly-report?force=1", INTERNAL), h.job, h.deps)).status).toBe(200);
    const lowerCase = new Request("https://frut.example.com/api/cron/nightly-report?dry_run=1", { headers: { authorization: `bearer ${CRON}` } });
    expect((await runCronJob(lowerCase, h.job, h.deps)).status).toBe(200);
    for (const token of [null, "nope"]) {
      await expect(runCronJob(req("/api/cron/nightly-report", token), h.job, h.deps)).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    }
    const noInternal = { ...h.deps, secrets: () => ({ cronSecret: CRON, internalSecret: null }) };
    await expect(runCronJob(req("/api/cron/nightly-report", INTERNAL), h.job, noInternal)).rejects.toMatchObject({ status: 401 });
    expect(h.computed).toHaveLength(3);
  });

  it("fails with the ConfigError when CRON_SECRET is missing, before computing", async () => {
    const h = harness();
    const missing = () => {
      throw new ConfigError("[cron] missing");
    };
    await expect(runCronJob(req("/api/cron/nightly-report"), h.job, { ...h.deps, secrets: missing })).rejects.toBeInstanceOf(ConfigError);
    expect(h.computed).toHaveLength(0);
  });

  it("fails with 400 for a bad date", async () => {
    const h = harness();
    await expect(runCronJob(req("/api/cron/nightly-report?date=2026-13-01"), h.job, h.deps)).rejects.toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
  });

  it("skips the off-DST twin invocation without claiming", async () => {
    const h = harness({ now: new Date("2026-12-16T19:30:00Z") }); // 20:30 Madrid
    const res = await runCronJob(req("/api/cron/nightly-report"), h.job, h.deps);
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({ skipped: "OUTSIDE_WINDOW", sent: false, madrid_hour: 20, expected_hour: 21 });
    expect(h.store.started).toHaveLength(0);
    expect(h.computed).toHaveLength(0);
  });

  it("runs once per Madrid day: claim, compute, send, finish ok", async () => {
    const h = harness();
    const res = await runCronJob(req("/api/cron/nightly-report"), h.job, h.deps);
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({
      job: "nightly-report",
      date: "2026-12-16",
      sent: true,
      channel: "telegram",
      report: { date: "2026-12-16", total: 1 },
      text: "plain/es: Cierre 2026-12-16",
    });
    expect(h.store.started).toEqual(["nightly-report@2026-12-16"]);
    expect(h.sent).toHaveLength(1);
    expect(h.store.finished).toEqual([{ status: "ok", details: { products: 1, sent: true, channel: "telegram", forced: false } }]);
    expect(JSON.parse(String(vi.mocked(console.info).mock.calls[0][0]))).toEqual({
      level: "info",
      event: "cron.sent",
      job: "nightly-report",
      date: "2026-12-16",
      channel: "telegram",
      forced: false,
    });
  });

  it("does nothing when the run was already claimed (duplicate delivery)", async () => {
    const h = harness({ claim: false });
    const res = await runCronJob(req("/api/cron/nightly-report"), h.job, h.deps);
    expect(await body(res)).toMatchObject({ skipped: "ALREADY_RAN", sent: false });
    expect(h.computed).toHaveLength(0);
    expect(h.sent).toHaveLength(0);
    expect(h.store.finished).toHaveLength(0);
  });

  it("dry_run computes and returns the text at any hour without claiming or sending", async () => {
    const h = harness({ now: new Date("2026-12-16T09:00:00Z") });
    const res = await runCronJob(req("/api/cron/nightly-report?dry_run=1&date=2026-12-15"), h.job, h.deps);
    expect(await body(res)).toMatchObject({ dry_run: true, sent: false, date: "2026-12-15", text: "plain/es: Cierre 2026-12-15" });
    expect(h.store.started).toHaveLength(0);
    expect(h.sent).toHaveLength(0);
  });

  it("force=1 skips the hour guard and the de-dup claim, and leaves cron_runs untouched", async () => {
    const h = harness({ now: new Date("2026-12-16T09:00:00Z"), claim: false });
    const res = await runCronJob(req("/api/cron/nightly-report?force=1"), h.job, h.deps);
    expect(await body(res)).toMatchObject({ sent: true, forced: true });
    expect(h.store.started).toHaveLength(0);
    expect(h.store.finished).toHaveLength(0);
    expect(h.sent).toHaveLength(1);
  });

  it("records provider failures as error and fails the run with 502 DELIVERY_FAILED", async () => {
    const h = harness({ delivery: { delivered: false, channel: "telegram", messageRef: null, error: "TELEGRAM_API" } });
    const err = await runCronJob(req("/api/cron/nightly-report"), h.job, h.deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({
      status: 502,
      code: "DELIVERY_FAILED",
      message: "No se pudo enviar el mensaje al encargado.",
      details: { job: "nightly-report", date: "2026-12-16", channel: "telegram", delivery_error: "TELEGRAM_API" },
    });
    expect(h.store.finished[0]).toMatchObject({ status: "error", details: { error: "TELEGRAM_API" } });
  });

  it("fails the run with 503 NOT_CONFIGURED when the bot is not configured (no green run without a report)", async () => {
    const h = harness({ delivery: { delivered: false, channel: "none", messageRef: null, error: "NOT_CONFIGURED" } });
    await expect(runCronJob(req("/api/cron/nightly-report"), h.job, h.deps)).rejects.toMatchObject({
      status: 503,
      code: "NOT_CONFIGURED",
      message: "No hay canal del bot configurado: el mensaje no se ha enviado.",
    });
    expect(h.store.finished[0]).toMatchObject({ status: "error", details: { sent: false, error: "NOT_CONFIGURED" } });
  });

  it("a dry run does not need a bot", async () => {
    const h = harness({ delivery: { delivered: false, channel: "none", messageRef: null, error: "NOT_CONFIGURED" } });
    expect((await runCronJob(req("/api/cron/nightly-report?dry_run=1"), h.job, h.deps)).status).toBe(200);
  });

  it("finishes with error and rethrows when computing fails", async () => {
    const boom = new Error("report_sales_by_product_shop: boom");
    const h = harness({ computeError: boom });
    await expect(runCronJob(req("/api/cron/nightly-report"), h.job, h.deps)).rejects.toBe(boom);
    expect(h.store.finished).toEqual([{ status: "error", details: { stage: "compute", message: "report_sales_by_product_shop: boom" } }]);
    expect(h.sent).toHaveLength(0);
  });

  it("works for the summer schedule too", async () => {
    const h = harness({ now: SUMMER_NIGHTLY });
    const res = await runCronJob(req("/api/cron/nightly-report"), h.job, h.deps);
    expect(await body(res)).toMatchObject({ date: "2026-07-16", sent: true });
  });
});

describe("cron_runs store", () => {
  it("calls try_start_cron_run / finish_cron_run with validated args", async () => {
    const fake = createFakeSupabase({
      rpc: {
        try_start_cron_run: () => ({ data: true, error: null }),
        finish_cron_run: () => ({ data: null, error: null }),
      },
    });
    const store = createCronRunStore(fake.client);
    expect(await store.tryStart("morning-forecast", "2026-12-16")).toBe(true);
    await store.finish("morning-forecast", "2026-12-16", "ok", { alerts: 3 });
    expect(fake.rpcCalls).toEqual([
      { name: "try_start_cron_run", args: { p_job_name: "morning-forecast", p_run_date: "2026-12-16" } },
      { name: "finish_cron_run", args: { p_job_name: "morning-forecast", p_run_date: "2026-12-16", p_status: "ok", p_details: { alerts: 3 } } },
    ]);
  });

  it("throws DbError when the claim cannot be made", async () => {
    const fake = createFakeSupabase({ rpc: { try_start_cron_run: () => ({ data: null, error: { message: "down" } }) } });
    const err = await createCronRunStore(fake.client)
      .tryStart("nightly-report", "2026-12-16")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DbError);
    expect(err).toMatchObject({ message: "rpc:try_start_cron_run: down" });
  });
});
