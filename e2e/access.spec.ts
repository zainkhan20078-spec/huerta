import { e2eEnv } from "./env";
import { expect, test } from "./support/fixtures";
import { enterPin, wrongPin } from "./support/login";

/** The PIN gate end to end: src/proxy.ts, the login action and the session cookies (ARCHITECTURE.md §5). */

test("without a session, a till page asks for the PIN and an API call answers 401", async ({ page }) => {
  await page.goto("/pos/1");
  await expect(page).toHaveURL(/\/login\?next=%2Fpos%2F1$/);
  await expect(page.getByRole("heading", { name: "Introduce el PIN" })).toBeVisible();
  await expect(page.getByText("Caja de Tienda 1", { exact: true })).toBeVisible();

  const response = await page.request.get("/api/pos/inventory");
  expect(response.status()).toBe(401);
  expect(await response.json()).toMatchObject({ error: { code: "UNAUTHENTICATED", message: "Sesión caducada. Introduce el PIN." } });
});

test("a Shop 1 staff session opens neither another till nor the owner area", async ({ till }) => {
  await till.goto("/pos/2");
  await expect(till).toHaveURL(/\/login\?next=%2Fpos%2F2$/);

  await till.goto("/admin");
  await expect(till).toHaveURL(/\/login\?next=%2Fadmin$/);
  await expect(till.getByText("Acceso del encargado", { exact: true })).toBeVisible();
});

test("five wrong PINs lock the address for a while, even for the right one", async ({ browser }) => {
  const env = e2eEnv();
  // An address of its own (reserved for examples), so that the lock is nobody else's in this suite.
  const context = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `203.0.113.${1 + Math.floor(Math.random() * 250)}` } });
  const page = await context.newPage();
  await page.goto("/login?next=%2Fadmin");
  const alert = page.getByRole("alert");
  const empty = page.getByRole("status").filter({ hasText: "PIN: 0 de 4 dígitos" });
  for (let attempt = 1; attempt <= 5; attempt++) {
    await enterPin(page, wrongPin(env));
    await expect(alert.filter({ hasText: "PIN incorrecto." })).toBeVisible();
    await expect(empty).toBeAttached();
  }
  await enterPin(page, env.ownerPin);
  await expect(alert.filter({ hasText: "Demasiados intentos. Espera 15 minutos." })).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await context.close();
});

test("on a paired till whose session ended, a wrong PIN is refused and STAFF_PIN reopens the till", async ({ till }) => {
  const env = e2eEnv();
  // Keep the device cookie: failed attempts then count against this new device, not against
  // the computer's address (5 failures in 15 minutes lock it), so local re-runs never lock /login.
  await till.context().clearCookies({ name: "frt_session" });
  await till.goto("/pos/1");
  await expect(till).toHaveURL(/\/login\?next=%2Fpos%2F1$/);

  await enterPin(till, wrongPin(env));
  await expect(till.getByRole("alert").filter({ hasText: "PIN incorrecto." })).toBeVisible();
  await expect(till.getByRole("status").filter({ hasText: "PIN: 0 de 4 dígitos" })).toBeAttached();

  await enterPin(till, env.staffPin);
  await expect(till).toHaveURL(/\/pos\/1$/);
  await expect(till.getByRole("heading", { level: 1, name: /^Caja / })).toBeVisible();
});
