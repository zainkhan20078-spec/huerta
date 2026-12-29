import type { Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";
import { openUnloading } from "./support/owner";

/**
 * The owner's screens keep things fixed at the edges: sticky heads above, the key bar below. A
 * control reached with the keyboard must never end up underneath them (WCAG 2.2, 2.4.11).
 */

/**
 * The badge of `next dev` is no part of the page: it takes a Tab stop, and after the focus has left
 * it its tooltip still lies over the last rows for a moment, so a fast machine found them covered.
 */
const withoutDevBadge = (page: Page) =>
  page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent = "nextjs-portal{display:none!important}";
    document.addEventListener("DOMContentLoaded", () => document.head.append(style));
  });

/** The control that has the focus, and whether something else is painted over its middle; null when the focus has left the page. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const control = document.activeElement;
    if (!(control instanceof HTMLElement) || control === document.body) return null;
    const box = control.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const name = (control.getAttribute("aria-label") ?? control.textContent ?? "").trim();
    return { name: `${name} at ${Math.round(box.top)}`, covered: top === null || !(control.contains(top) || top.contains(control)) };
  });

/** Every control of the page in one direction, however many there are, until the focus leaves it. */
async function walk(page: Page, key: "Tab" | "Shift+Tab"): Promise<{ stops: number; covered: string[] }> {
  const covered: string[] = [];
  for (let stops = 0; stops < 600; stops++) {
    await page.keyboard.press(key);
    const control = await focused(page);
    if (control === null) return { stops, covered };
    if (control.covered) covered.push(control.name);
  }
  throw new Error("The focus never left the page.");
}

for (const [size, viewport] of [
  ["a phone", { width: 390, height: 844 }],
  ["a tablet", { width: 1180, height: 820 }],
] as const) {
  test(`on ${size}, the keyboard never lands on a control hidden under a head or a key bar`, async ({ owner }) => {
    test.setTimeout(120_000);
    await withoutDevBadge(owner);
    await owner.setViewportSize(viewport);
    for (const [screen, heading] of [
      ["/admin", /^Hoy, /],
      ["/admin/cierre", /^Cierre del /],
      ["/admin/compra", /^Compra para /],
      ["/admin/unloading", "Descarga y precios"],
      ["/admin/ajustes", "Funciones"],
    ] as const) {
      await owner.goto(screen);
      await expect(owner.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      const forwards = await walk(owner, "Tab");
      const backwards = await walk(owner, "Shift+Tab");
      expect([screen, forwards.covered, backwards.covered]).toEqual([screen, [], []]);
      // The same controls both ways, and at least the header's or the list's own: how many more there are is the day's.
      expect([screen, backwards.stops]).toEqual([screen, forwards.stops]);
      expect(forwards.stops, screen).toBeGreaterThan(3);
    }
  });
}

test("a dialog of text that does not fit the phone is read to its end with the keyboard", async ({ owner }) => {
  await owner.setViewportSize({ width: 390, height: 480 });
  await openUnloading(owner);
  await owner.getByRole("button", { name: /^Publicar (en las 3 tiendas|precios)/ }).click();
  const dialog = owner.getByRole("dialog", { name: /^Publicar (en las 3 tiendas|precios)$/ });
  const text = dialog.getByRole("group", { name: /^Publicar (en las 3 tiendas|precios)$/ });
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

test("«Cambiar un precio» starts in the search, and Enter saves a valid price once", async ({ owner }) => {
  await openUnloading(owner);
  await owner.getByRole("button", { name: "Cambiar un precio" }).click();
  await expect(owner.getByRole("dialog").getByLabel("Producto", { exact: true })).toBeFocused();
  await owner.keyboard.type("tomate daniela");
  await owner.getByRole("dialog").getByRole("button", { name: /^Tomate Daniela/ }).click();
  const dialog = owner.getByRole("dialog", { name: "Tomate Daniela" });
  const price = dialog.getByLabel("Precio de venta (€/kg)", { exact: true });
  await expect(price).toBeFocused();
  const before = await price.inputValue();
  const next = before === "2,45" ? "2,55" : "2,45";

  // A margin out of range: nothing to save, by key or by Enter.
  await dialog.getByLabel("Margen sobre coste (%)", { exact: true }).fill("1000");
  await expect(dialog.getByRole("button", { name: /^Cambiar/ })).toBeDisabled();
  await price.fill(next);
  await owner.keyboard.press("Enter");
  await owner.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(owner.getByText(`Precio cambiado: Tomate Daniela, ${next} €/kg`)).toBeVisible();
});

test("on a phone, a missing rate comes into view and has the focus", async ({ owner }) => {
  await owner.setViewportSize({ width: 390, height: 844 });
  await openUnloading(owner);
  await owner.getByRole("button", { name: "Añadir a mano" }).click();
  const form = owner.getByRole("dialog", { name: "Añadir producto a mano" });
  await form.getByLabel("Producto", { exact: true }).fill("Producto sin IVA");
  await form.getByRole("radio", { name: "Otros" }).click();
  await form.getByLabel("Coste proveedor", { exact: true }).fill("2,00");
  await form.getByLabel("Peso total", { exact: true }).fill("10");
  await form.getByRole("group", { name: "Cajas para Tienda 1" }).getByRole("button", { name: "Sumar 1" }).click();
  await form.getByRole("button", { name: "Añadir", exact: true }).click();
  await expect(form.getByRole("radio", { name: "4 %" })).toBeFocused();
  await expect(form.getByText("Elige el IVA.", { exact: true })).toBeInViewport();
});
