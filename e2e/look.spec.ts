import { cobrarCorner, DEAF_MS, expectOneLook, openClosing, picture, SIZES, tabletOf } from "./support/closing";
import { expect, test } from "./support/fixtures";
import { openTill } from "./support/till";

/**
 * One look for "Cerrar tienda" (BUILD.md, section 6): the list and every step that is switched on, in three sizes.
 * No system keyboard, 64 px to touch, one green key where "Cobrar" lies, nothing sideways. A step is on this list by
 * being in the closing; whoever builds one adds its other states (a result, a question) to a spec of its own with
 * expectOneLook().
 */

const TITLES = ["Qué queda", "Ventas de la balanza", "Contar el dinero", "Contar envasados"];

for (const size of SIZES) {
  const at = `${size.width}x${size.height}`;
  test(`every screen of the closing keeps to one look at ${at}`, async ({ till, browser }) => {
    test.setTimeout(120_000);
    await till.setViewportSize(size);
    await openTill(till);
    const corner = await cobrarCorner(till);
    await openClosing(till);
    await expectOneLook(till, corner, `Tienda 1, list, ${at}`);

    const tablet = await tabletOf(browser, 3);
    await tablet.setViewportSize(size);
    await openClosing(tablet);
    await expectOneLook(tablet, corner, `Tienda 3, list, ${at}`);
    await picture(tablet, "01-list-shop3");
    for (const title of TITLES) {
      const row = tablet.getByRole("button", { name: new RegExp(`^${title}`) }).first();
      if ((await row.count()) === 0) continue;
      await row.click();
      await expect(tablet.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expectOneLook(tablet, corner, `${title}, ${at}`);
      await picture(tablet, `03-step-${title.toLowerCase().replaceAll(" ", "-")}`);
      await tablet.getByRole("button", { name: "Pasos" }).click();
      await tablet.waitForTimeout(DEAF_MS);
    }
    await tablet.context().close();
  });
}
