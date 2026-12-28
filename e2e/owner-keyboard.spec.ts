import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";

/**
 * The owner's screens keep things fixed at the edges: sticky heads above, the key bar below. A
 * control reached with the keyboard must never end up underneath them (WCAG 2.2, 2.4.11).
 */

/** The control that has the focus, when something else is painted over its middle. */
const coveredControl = (page: Page) =>
  page.evaluate(() => {
    const control = document.activeElement;
    if (!(control instanceof HTMLElement) || control.closest("main") === null) return null;
    const box = control.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (top !== null && (control.contains(top) || top.contains(control))) return null;
    return `${control.getAttribute("aria-label") ?? control.textContent?.trim()} at ${Math.round(box.top)}`;
  });

async function walk(page: Page, key: "Tab" | "Shift+Tab", steps: number): Promise<string[]> {
  const covered: string[] = [];
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press(key);
    const control = await coveredControl(page);
    if (control !== null) covered.push(control);
  }
  return covered;
}

for (const [size, viewport] of [
  ["a phone", { width: 390, height: 844 }],
  ["a tablet", { width: 1180, height: 820 }],
] as const) {
  test(`on ${size}, the keyboard never lands on a control hidden under a head or a key bar`, async ({ owner }) => {
    await owner.setViewportSize(viewport);
    for (const [screen, heading] of [
      ["/admin/cierre", /^Cierre del /],
      ["/admin/compra", /^Compra para /],
      ["/admin/unloading", "Descarga y precios"],
    ] as const) {
      await owner.goto(screen);
      await expect(owner.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      expect(await walk(owner, "Tab", 45), `${screen}, forwards`).toEqual([]);
      expect(await walk(owner, "Shift+Tab", 30), `${screen}, backwards`).toEqual([]);
    }
  });
}
