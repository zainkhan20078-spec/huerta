"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { action } from "@/lib/actions";
import { safeEqual } from "@/lib/auth/bearer";
import { decideLogin, LOGIN_MESSAGES, loginLocked } from "@/lib/auth/login-decision";
import { clientKey, markSucceeded, reserveAttempt } from "@/lib/auth/pin-limiter";
import { getTrustedDevice, setSessionCookie, setTrustedDeviceCookie } from "@/lib/auth/session";
import { newTill } from "@/lib/auth/till-name";
import { sanitizeNextPath } from "@/lib/auth/session-token";
import type { ActionResult } from "@/lib/contracts";
import { getAuthEnv } from "@/lib/env";
import { AppError, parseInput } from "@/lib/errors";
import { getServiceClient } from "@/lib/supabase/server";

const LoginInputSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, LOGIN_MESSAGES.invalidPin),
  next: z.string().max(512).nullable(),
});

/**
 * Unlocks the app with a 4-digit PIN (ARCHITECTURE.md §5):
 *  - OWNER_PIN -> owner session; opened from a till (`next` = /pos/<id>) only a staff session for it.
 *  - STAFF_PIN -> staff session bound to the shop in `next`, POS only.
 * Order: reserve the attempt (pin-limiter) -> compare both PINs -> decideLogin -> mark the
 * attempt succeeded -> cookies. The trusted-device cookie is (re)issued after every login.
 */
export async function loginWithPin(input: { pin: string; next: string | null }): Promise<ActionResult<{ redirectTo: string }>> {
  return action("login", "public", async () => {
    const { pin, next } = parseInput(LoginInputSchema, input, LOGIN_MESSAGES.invalidPin);
    const { authSecret, ownerPin, staffPin } = getAuthEnv();
    const db = getServiceClient();
    const device = await getTrustedDevice();
    const attempt = await reserveAttempt(db, await clientKey(authSecret, device), device);

    // Both comparisons, always: constant work whichever PIN was typed.
    const matchesOwner = safeEqual(pin, ownerPin);
    const matchesStaff = safeEqual(pin, staffPin);
    const decision = decideLogin({ matchesOwner, matchesStaff, next: sanitizeNextPath(next), staffPinOnly: attempt.staffPinOnly });

    switch (decision.kind) {
      case "grant":
        await markSucceeded(db, attempt.attemptId);
        await setSessionCookie(decision.session);
        await setTrustedDeviceCookie({ ...(device ?? newTill(randomUUID())), scope: decision.session.role });
        return { redirectTo: decision.redirectTo };
      case "choose_shop":
        // Right PIN, but it only unlocks a specific till: not a failure, and no session.
        await markSucceeded(db, attempt.attemptId);
        throw new AppError(422, "CHOOSE_SHOP", LOGIN_MESSAGES.chooseShop);
      case "wrong_pin":
        throw new AppError(401, "WRONG_PIN", LOGIN_MESSAGES.wrongPin);
      case "staff_pin_only":
        throw loginLocked(LOGIN_MESSAGES.lockedStaffPinOnly);
      default: {
        const unreachable: never = decision;
        throw new Error(`unhandled login decision ${JSON.stringify(unreachable)}`);
      }
    }
  });
}
