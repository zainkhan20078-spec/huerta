import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { openUnloading } from "./support/owner";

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
    // The badge of `next dev` is no part of the page, and shows a tooltip when Tab gets to it.
    const top = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2).find((e) => e.tagName !== "NEXTJS-PORTAL");
    if (top !== undefined && (control.contains(top) || top.contains(control))) return null;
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

test("a dialog of text that does not fit the phone is read to its end with the keyboard", async ({ owner }) => {
  await owner.setViewportSize({ width: 390, height: 480 });
  await openUnloading(owner);
  await owner.getByRole("button", { name: /^Publicar en las 3 tiendas/ }).click();
  const dialog = owner.getByRole("dialog", { name: "Publicar en las 3 tiendas" });
  const text = dialog.getByRole("group", { name: "Publicar en las 3 tiendas" });
  await expect(text).toBeVisible();
  const hidden = () => text.evaluate((box) => Math.round(box.scrollHeight - box.clientHeight - box.scrollTop));
  expect(await hidden()).toBeGreaterThan(0);
  // The first stop after the key that closes it.
  await owner.keyboard.press("Tab");
  await expect(text).toBeFocused();
  await owner.keyboard.press("End");
  await expect.poll(hidden).toBeLessThanOrEqual(1);

  // Whole on a taller screen it needs no stop of its own.
  await owner.setViewportSize({ width: 390, height: 1000 });
  await expect(text).toHaveCount(0);
});
