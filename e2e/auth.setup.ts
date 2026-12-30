import { e2eEnv } from "./env";
import { authFile, expect, test as setup } from "./support/fixtures";
import { enterPin } from "./support/login";

/** The run's first sign-in: the development server compiles the page and builds the demo database while it waits. */
const FIRST_SIGN_IN_MS = 60_000;
setup.describe.configure({ timeout: 2 * FIRST_SIGN_IN_MS });

/**
 * Signs in once per run, the way people do, and saves the cookies for the `till` and
 * `owner` fixtures. Each run starts from a new browser, so it pairs a new device: failed
 * PIN attempts of earlier runs never count against it.
 */

setup("STAFF_PIN unlocks the Tienda 1 till", async ({ page }) => {
  await page.goto("/pos/1");
  await expect(page).toHaveURL(/\/login\?next=%2Fpos%2F1$/);
  await expect(page.getByRole("heading", { name: "Introduce el PIN" })).toBeVisible();
  await expect(page.getByText("Caja de Tienda 1", { exact: true })).toBeVisible();

  await enterPin(page, e2eEnv().staffPin);

  await expect(page).toHaveURL(/\/pos\/1$/, { timeout: FIRST_SIGN_IN_MS });
  await expect(page.getByRole("heading", { level: 1, name: /^Caja / })).toBeVisible();
  await page.context().storageState({ path: authFile("staff") });
});

setup("OWNER_PIN opens the owner area", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin$/);
  await expect(page.getByText("Acceso del encargado", { exact: true })).toBeVisible();

  await enterPin(page, e2eEnv().ownerPin);

  await expect(page).toHaveURL(/\/admin$/, { timeout: FIRST_SIGN_IN_MS });
  await expect(page.getByRole("navigation", { name: "Secciones del encargado" })).toBeVisible();
  await page.context().storageState({ path: authFile("owner") });
});
