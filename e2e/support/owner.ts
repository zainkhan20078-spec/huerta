import { expect, type Page } from "@playwright/test";

/** A figure as the owner's tables and sums print it, without its unit: "1.234,50" is 123450 cents, "1.204" tickets, a dash none. */
function figureIn(text: string): number {
  return Number((/\d[\d.,]*/.exec(text)?.[0] ?? "0").replace(/[.,]/g, ""));
}

export interface DayFigures {
  revenueCents: number;
  tickets: number;
}

/**
 * Opens the unloading and price review screen (/admin/unloading). The page streams in behind
 * src/app/admin/unloading/loading.tsx, which has no buttons: right after goto() there may be no cards yet,
 * so a count taken then says 0.
 */
export async function openUnloading(owner: Page): Promise<void> {
  await owner.goto("/admin/unloading");
  await expect(owner.getByRole("main").getByRole("button").first()).toBeVisible();
}

/**
 * One shop's figures of today on the owner dashboard (/admin, already open): its term of the sum
 * and its row of the table under it. Before the first sale there is no sum, but "Todavía no hay
 * ventas hoy.".
 */
export async function todayOnDashboard(owner: Page, shop: string): Promise<DayFigures> {
  const today = owner.getByRole("region", { name: /^Hoy, / });
  await expect(today).toBeVisible();
  if (await today.getByText("Todavía no hay ventas hoy.").isVisible()) return { revenueCents: 0, tickets: 0 };
  const term = today.getByRole("term").filter({ hasText: new RegExp(`^${shop}$`) });
  const revenue = await term.locator("..").getByRole("definition").innerText();
  // The first column after the shop's name.
  const tickets = await today.getByRole("row").filter({ has: owner.getByRole("rowheader", { name: shop, exact: true }) }).getByRole("cell").first().innerText();
  return { revenueCents: figureIn(revenue), tickets: figureIn(tickets) };
}
