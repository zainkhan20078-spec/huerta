import { z } from "zod";
import { toCents } from "@/lib/money";
import { e2eEnv } from "./env";
import { expect, test } from "./support/fixtures";
import { todayOnDashboard } from "./support/owner";

/**
 * Spec §S5: the scheduled jobs, called as Vercel Cron does (Bearer CRON_SECRET). dry_run
 * computes today's message and returns it without sending it or claiming the day's run.
 */

const DryRunSchema = z.object({ dry_run: z.literal(true), sent: z.literal(false), text: z.string().min(1) });

const NightlyReportSchema = DryRunSchema.extend({
  job: z.literal("nightly-report"),
  report: z.object({
    shop_totals: z.array(z.object({ shop_name: z.string(), revenue: z.number(), tickets: z.number().int() })).length(3),
  }),
});

function cronHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${e2eEnv().cronSecret}` };
}

test("the nightly report answers only to the cron secret and agrees with the owner's figures for today", async ({ request, owner }) => {
  const anonymous = await request.get("/api/cron/nightly-report?dry_run=1");
  expect(anonymous.status()).toBe(401);

  const response = await request.get("/api/cron/nightly-report?dry_run=1", { headers: cronHeaders() });
  expect(response.status()).toBe(200);
  const { report } = NightlyReportSchema.parse(await response.json());

  await owner.goto("/admin");
  for (const shop of report.shop_totals) {
    expect(await todayOnDashboard(owner, shop.shop_name), shop.shop_name).toEqual({ revenueCents: toCents(shop.revenue), tickets: shop.tickets });
  }
});

test("the morning forecast leaves out products that are not on sale", async ({ request }) => {
  const response = await request.get("/api/cron/morning-forecast?dry_run=1", { headers: cronHeaders() });
  expect(response.status()).toBe(200);
  const body = await response.json();
  DryRunSchema.extend({ job: z.literal("morning-forecast") }).parse(body);
  // Inactive in the seed: out of season in winter (supabase/seed.sql).
  expect(JSON.stringify(body)).not.toContain("Tomate Rosa de Barbastro");
});

test("the health check reports the database up", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ status: "ok", db: "up" });
});
