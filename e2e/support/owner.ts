import type { Page } from "@playwright/test";
import { centsIn } from "./money";

export interface DayFigures {
  revenueCents: number;
  tickets: number;
}

/**
 * One shop's card under "Hoy" on the owner dashboard (/admin, already open). The cards are
 * the layout from 640 px up; the suite runs at 1280 px.
 */
export async function todayOnDashboard(owner: Page, shop: string): Promise<DayFigures> {
  const card = owner.getByRole("region", { name: /^Hoy · / }).getByRole("heading", { level: 3, name: shop }).locator("..");
  const revenue = await card.getByRole("paragraph").first().innerText();
  const tickets = await card.locator("div").filter({ has: owner.getByText("Tickets", { exact: true }) }).getByRole("definition").innerText();
  return { revenueCents: centsIn(revenue), tickets: Number(tickets.replace(/\./g, "")) };
}
