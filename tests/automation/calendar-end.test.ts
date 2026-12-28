import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import TomorrowBuyingLayout from "@/app/admin/compra/layout";
import { PurchaseWarnings } from "@/components/admin/purchase/PurchaseWarnings";
import { calendarNotice, loadCalendarEnd } from "@/lib/forecast/calendar-notice";
import { getServiceClient } from "@/lib/supabase/server";
import type * as SupabaseServerModule from "@/lib/supabase/server";
import { calendarReport } from "../../scripts/check-calendar.mjs";
import { createFakeSupabase } from "../support/fake-supabase";

/** Who hears that the list of holidays ends, and when. Nothing here depends on today's date. */

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("@/lib/features/server", () => ({ featureOn: async () => true }));
vi.mock("@/lib/supabase/server", async (original) => ({ ...(await original<typeof SupabaseServerModule>()), getServiceClient: vi.fn() }));

const databaseAnswers = (answer: { data: unknown; error: unknown }) => vi.mocked(getServiceClient).mockReturnValue(createFakeSupabase({ query: () => answer as never }).client);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Compra", () => {
  it("tells the owner in one line from three months before the end, and once it has ended", () => {
    expect(calendarNotice("2027-12-31", "2027-09-30")).toBeNull();
    expect(calendarNotice("2027-12-31", "2027-10-01")).toBe("Huerta conoce los festivos hasta el viernes 31 de diciembre de 2027. Pide a quien la mantiene que añada los siguientes.");
    expect(calendarNotice("2027-12-31", "2027-12-31")).toContain("hasta el viernes 31 de diciembre de 2027");
    expect(calendarNotice("2027-12-31", "2028-01-02")).toBe(
      "Huerta no conoce los festivos posteriores al viernes 31 de diciembre de 2027, y la compra no cuenta con ellos. Pide a quien la mantiene que los añada.",
    );
    expect(calendarNotice("2028-12-31", "2027-10-01")).toBeNull();
    expect(calendarNotice(null, "2027-10-01")).toBeNull();
  });

  it("adds that line to the screen's one notice, and nothing at all before", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2027-10-04T08:00:00Z") });
    databaseAnswers({ data: [{ event_date: "2027-12-31" }], error: null });
    const screen = async (warnings: { text: string }[]) => renderToStaticMarkup((await TomorrowBuyingLayout({ children: createElement(PurchaseWarnings, { warnings }) })) as ReactElement);
    expect((await screen([])).match(/<li/g)).toHaveLength(1);
    const both = await screen([{ text: "Falta 1 día por vender." }]);
    expect(both.match(/role="status"/g)).toHaveLength(1);
    expect(both).toMatch(/Falta 1.*Huerta conoce los festivos/);
    vi.setSystemTime(Date.parse("2027-06-01T08:00:00Z"));
    expect(await screen([])).toBe("");
  });

  it("still opens when the list cannot be read, and bothers no visitor of the public demo", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    databaseAnswers({ data: null, error: { message: "down", code: "08006" } });
    expect(await loadCalendarEnd()).toBeNull();
    vi.mocked(getServiceClient).mockImplementation(() => {
      throw new Error("not configured");
    });
    expect(await loadCalendarEnd()).toBeNull();
    databaseAnswers({ data: [{ event_date: "2027-12-31" }], error: null });
    expect(await loadCalendarEnd()).toBe("2027-12-31");
    vi.stubEnv("PUBLIC_DEMO", "1");
    expect(await loadCalendarEnd()).toBeNull();
  });
});

describe("scripts/check-calendar.mjs", () => {
  it("says what to add, for the year after the last one", () => {
    expect(calendarReport("2027-12-31", "2027-09-30")).toMatchObject({ ok: true });
    const report = calendarReport("2027-12-31", "2027-10-01");
    expect(report).toMatchObject({ ok: false, title: "The holiday calendar ends on 2027-12-31, in 91 days" });
    for (const part of ["holidays of 2028", "BOA", "20271201000000_calendar_2028.sql", "docs/DATABASE.md", "supabase db push"]) expect(report.text).toContain(part);
    expect(calendarReport("2027-12-31", "2028-02-01").title).toBe("The holiday calendar ended on 2027-12-31");
  });

  it("warns but never fails at the end of the check, and fails in the weekly job", () => {
    // Long after any calendar this project will have when somebody reads this.
    const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/check-calendar.mjs", "--today", "2090-01-01", ...args], { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "" } });
    const [check, weekly] = [run(), run("--strict")];
    expect([check.status, check.stdout]).toEqual([0, expect.stringMatching(/WARNING\. The holiday calendar ended on/)]);
    expect([weekly.status, weekly.stdout]).toEqual([1, expect.stringContaining("Add the holidays of")]);
  }, 60_000);

  it("is the last step of the check, and the weekly job runs it strictly", () => {
    const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts.check).toMatch(/&& npm run calendar:check$/);
    expect(scripts["calendar:check"]).toBe("node scripts/check-calendar.mjs");
    const workflow = readFileSync(".github/workflows/calendar.yml", "utf8");
    expect(workflow).toMatch(/schedule:\s+- cron:/);
    expect(workflow).toContain("node scripts/check-calendar.mjs --strict");
  });
});
