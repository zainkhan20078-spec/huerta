import "server-only";
import { z } from "zod";
import { notAuthorized } from "@/lib/auth/auth-error";
import { matchesBearer } from "@/lib/auth/bearer";
import { getBotLocale, renderOwnerText, sendOwnerMessage, type OwnerMessage, type OwnerSendResult } from "@/lib/bot";
import { getCronSecret, getInternalApiSecret, type BotLocale } from "@/lib/env";
import { AppError, parseInput } from "@/lib/errors";
import type { FeatureKey } from "@/lib/features/registry";
import { featureOn } from "@/lib/features/server";
import { jsonOk } from "@/lib/http";
import { log } from "@/lib/log";
import type { Json } from "@/lib/supabase/database.types";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import { madridParts, madridToday } from "@/lib/time";

/**
 * Shared runner for the scheduled jobs (Vercel Cron or n8n), called inside route():
 *   auth (Bearer CRON_SECRET | INTERNAL_API_SECRET, constant time)
 *   -> query (?date=YYYY-MM-DD, ?force=1, ?dry_run=1)
 *   -> Madrid-hour guard (vercel.json schedules each job twice in UTC to cover DST)
 *   -> try_start_cron_run (at-least-once delivery de-dup)
 *   -> compute -> send to the owner -> finish_cron_run(ok|error, details)
 *
 * ?force=1 skips the hour guard AND the de-dup claim (manual re-sends); it does not
 * touch cron_runs, so a forced test run never suppresses that night's scheduled run.
 * ?dry_run=1 computes and returns the text without sending or claiming (any hour).
 *
 * Failures are thrown (AppError / ConfigError / DbError) so route() answers them and the
 * cron dashboard shows the run as failed: 401 bad token, 400 bad query, 503 no CRON_SECRET
 * or no bot channel, 502 the provider refused the message, 500/503 compute failed.
 */

export type CronJobName = "nightly-report" | "morning-forecast";

/** Madrid local hour at which each job is allowed to run (21:30 and 04:30). */
export const CRON_JOB_HOURS: Record<CronJobName, number> = {
  "nightly-report": 21,
  "morning-forecast": 4,
};

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export interface CronSecrets {
  cronSecret: string;
  internalSecret: string | null;
}

/** CRON_SECRET is required (ConfigError -> 503); INTERNAL_API_SECRET is optional. */
export function readCronSecrets(): CronSecrets {
  return { cronSecret: getCronSecret(), internalSecret: getInternalApiSecret() };
}

// ---------------------------------------------------------------------------
// Query & hour guard
// ---------------------------------------------------------------------------

const Flag = z
  .enum(["1", "0", "true", "false"])
  .optional()
  .transform((v) => v === "1" || v === "true");

const CronQuerySchema = z.object({
  date: z.iso.date().optional(),
  force: Flag,
  dry_run: Flag,
});

export interface CronQuery {
  date: string;
  force: boolean;
  dryRun: boolean;
}

/** Throws ValidationError (400) for an invalid date or flag. */
export function parseCronQuery(url: URL, now: Date): CronQuery {
  const raw: Record<string, string> = {};
  for (const key of ["date", "force", "dry_run"]) {
    const v = url.searchParams.get(key);
    if (v !== null && v !== "") raw[key] = v;
  }
  const query = parseInput(CronQuerySchema, raw, "Parámetros no válidos (date=YYYY-MM-DD, force=1, dry_run=1).");
  return { date: query.date ?? madridToday(now), force: query.force, dryRun: query.dry_run };
}

export function isWithinRunWindow(job: CronJobName, now: Date): boolean {
  return madridParts(now).hour === CRON_JOB_HOURS[job];
}

// ---------------------------------------------------------------------------
// cron_runs bookkeeping
// ---------------------------------------------------------------------------

export type CronRunStatus = "ok" | "error";

export interface CronRunStore {
  /** true = this caller owns (job, date). Throws DbError. */
  tryStart(job: CronJobName, date: string): Promise<boolean>;
  finish(job: CronJobName, date: string, status: CronRunStatus, details: Json): Promise<void>;
}

const TryStartArgs = z.object({ p_job_name: z.enum(["nightly-report", "morning-forecast"]), p_run_date: z.iso.date() });
const FinishArgs = TryStartArgs.extend({ p_status: z.enum(["ok", "error"]) });

export function createCronRunStore(client: ServiceClient): CronRunStore {
  return {
    async tryStart(job, date) {
      const args = TryStartArgs.parse({ p_job_name: job, p_run_date: date });
      return callRpc(client, "try_start_cron_run", args, z.boolean());
    },
    async finish(job, date, status, details) {
      const args = FinishArgs.parse({ p_job_name: job, p_run_date: date, p_status: status });
      await callRpc(client, "finish_cron_run", { ...args, p_details: details }, z.unknown());
    },
  };
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

export interface CronComputation {
  /** Merged into the JSON response, e.g. { report } or { forecast }. */
  payload: Record<string, unknown>;
  /** What to send to the owner (rendered per channel style/locale). */
  message: OwnerMessage;
  /** There is nothing to tell: nothing is sent, and the run is done. */
  silent?: boolean;
  /** Compact summary stored in cron_runs.details. */
  summary: { [key: string]: Json | undefined };
}

export interface CronJobDefinition {
  name: CronJobName;
  /** The switch in "Funciones" that turns the job off. */
  feature?: FeatureKey;
  /** Loads data and builds the message for `date`. Throws on data errors. */
  compute(date: string): Promise<CronComputation>;
}

export interface CronDeps {
  now: () => Date;
  secrets: () => CronSecrets;
  store: () => CronRunStore;
  send: (message: OwnerMessage) => Promise<OwnerSendResult>;
  locale: () => BotLocale;
  /** Feature switches; absent = everything on. */
  isOn?: (feature: FeatureKey) => Promise<boolean>;
}

/** Production wiring (env, service client, configured bot channel). Evaluated lazily per request. */
export function defaultCronDeps(): CronDeps {
  return {
    now: () => new Date(),
    secrets: readCronSecrets,
    store: () => createCronRunStore(getServiceClient()),
    send: (message) => sendOwnerMessage(message),
    locale: getBotLocale,
    isOn: (feature) => featureOn(feature),
  };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runCronJob(request: Request, job: CronJobDefinition, deps: CronDeps): Promise<Response> {
  const secrets = deps.secrets();
  if (!matchesBearer(request, [secrets.cronSecret, secrets.internalSecret])) throw notAuthorized();

  const now = deps.now();
  const { date, force, dryRun } = parseCronQuery(new URL(request.url), now);
  const base = { job: job.name, date };

  if (!force && !dryRun && !isWithinRunWindow(job.name, now)) {
    return jsonOk({ ...base, sent: false, skipped: "OUTSIDE_WINDOW", madrid_hour: madridParts(now).hour, expected_hour: CRON_JOB_HOURS[job.name] });
  }

  // Off means off, forced and dry runs too. Nothing is claimed, so switching it back on the
  // same day still lets the job run.
  if (job.feature && deps.isOn && !(await deps.isOn(job.feature))) return jsonOk({ ...base, sent: false, skipped: "FEATURE_OFF" });

  const store = !force && !dryRun ? deps.store() : null;
  if (store && !(await store.tryStart(job.name, date))) return jsonOk({ ...base, sent: false, skipped: "ALREADY_RAN" });

  const finish = async (status: CronRunStatus, details: Json): Promise<void> => {
    if (!store) return;
    try {
      await store.finish(job.name, date, status, details);
    } catch (err) {
      log.error("cron.finish_failed", { job: job.name, date }, err);
    }
  };

  let computation: CronComputation;
  try {
    computation = await job.compute(date);
  } catch (err) {
    await finish("error", { stage: "compute", message: errorMessage(err).slice(0, 500) });
    throw err;
  }

  if (computation.silent) {
    await finish("ok", { ...computation.summary, sent: false, nothing_to_say: true });
    return jsonOk({ ...base, sent: false, skipped: "NOTHING_TO_SAY", ...computation.payload });
  }
  const text = renderOwnerText(computation.message, "plain", deps.locale());
  if (dryRun) return jsonOk({ ...base, dry_run: true, sent: false, ...computation.payload, text });

  const delivery = await deps.send(computation.message);
  await finish(delivery.delivered ? "ok" : "error", {
    ...computation.summary,
    sent: delivery.delivered,
    channel: delivery.channel,
    forced: force,
    ...(delivery.error ? { error: delivery.error } : {}),
  });

  if (!delivery.delivered) {
    // Both fail the run, so the cron dashboard shows it red instead of a silent 200.
    const details = { ...base, channel: delivery.channel, delivery_error: delivery.error ?? "SEND_FAILED" };
    if (delivery.error === "NOT_CONFIGURED") throw new AppError(503, "NOT_CONFIGURED", "No hay canal del bot configurado: el mensaje no se ha enviado.", details);
    throw new AppError(502, "DELIVERY_FAILED", "No se pudo enviar el mensaje al encargado.", details);
  }

  log.info("cron.sent", { job: job.name, date, channel: delivery.channel, forced: force });
  return jsonOk({ ...base, sent: true, channel: delivery.channel, forced: force, ...computation.payload, text });
}
