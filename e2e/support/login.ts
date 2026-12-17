import type { Page } from "@playwright/test";
import type { E2eEnv } from "../env";

/** Types a PIN on the keypad of /login; the form submits itself after the 4th digit. */
export async function enterPin(page: Page, pin: string): Promise<void> {
  for (const digit of pin) await page.getByRole("button", { name: digit, exact: true }).click();
}

/** A 4-digit PIN that is neither OWNER_PIN nor STAFF_PIN. */
export function wrongPin(env: Pick<E2eEnv, "ownerPin" | "staffPin">): string {
  const pin = ["0000", "1111", "2222"].find((p) => p !== env.ownerPin && p !== env.staffPin);
  if (pin === undefined) throw new Error("unreachable: two PINs cannot rule out three candidates");
  return pin;
}
