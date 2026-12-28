import { expect, type Page } from "@playwright/test";
import { centsIn } from "./money";

export interface DayFigures {
  revenueCents: number;
  tickets: number;
}

/**
 * Opens the unloading and price review screen (/admin/unloading). The page streams in behind
 * src/app/admin/loading.tsx, which has no buttons: right after goto() there may be no cards yet,
 * so a count taken then says 0.
 */
export async function openUnloading(owner: Page): Promise<void> {
  await owner.goto("/admin/unloading");
  await expect(owner.getByRole("main").getByRole("button").first()).toBeVisible();
}

/**
 * One shop's row of the "Hoy" table on the owner dashboard (/admin, already open). Before the
 * first sale of the day the table is replaced by "Todavía no hay ventas hoy.".
 */
export async function todayOnDashboard(owner: Page, shop: string): Promise<DayFigures> {
  const today = owner.getByRole("region", { name: /^Hoy, / });
  await expect(today).toBeVisible();
  if (await today.getByText("Todavía no hay ventas hoy.").isVisible()) return { revenueCents: 0, tickets: 0 };
  // Columns after the shop name: ventas, tickets, ticket medio, margen.
  const cells = today.getByRole("row").filter({ has: owner.getByRole("rowheader", { name: shop, exact: true }) }).getByRole("cell");
  const revenue = await cells.nth(0).innerText();
  const tickets = await cells.nth(1).innerText();
  return { revenueCents: centsIn(revenue), tickets: Number(tickets.replace(/\./g, "")) };
}
