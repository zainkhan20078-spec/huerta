"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { action } from "@/lib/actions";
import { safeEqual } from "@/lib/auth/bearer";
import { decideLogin, LOGIN_MESSAGES, loginLocked } from "@/lib/auth/login-decision";
import { clientKey, markSucceeded, reserveAttempt } from "@/lib/auth/pin-limiter";
import { getTrustedDevice, setSessionCookie, setTrustedDeviceCookie } from "@/lib/auth/session";
import { sanitizeNextPath } from "@/lib/auth/session-token";
import type { ActionResult } from "@/lib/contracts";
import { getAuthEnv, getAuthSecret } from "@/lib/env";
import { AppError, parseInput } from "@/lib/errors";
import { getServiceClient } from "@/lib/supabase/server";
import { DEMO_PINS, visitorNetwork } from "@/lib/public-demo/config";
import { isPublicDemo } from "@/lib/public-demo/state";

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
    // The published demo PINs open only a database marked as a demo, never a real shop's.
    const demo = await isPublicDemo();
    const authSecret = getAuthSecret();
    const { ownerPin, staffPin } = demo ? DEMO_PINS : getAuthEnv();
    const db = getServiceClient();
    const device = await getTrustedDevice();
    // Public demo (its PINs are published): limit per IP only, never per droppable device
    // cookie and without the global cap, so one visitor cannot lock everyone else out.
    const key = await clientKey(authSecret, demo ? null : device, demo ? visitorNetwork : undefined);
    const attempt = await reserveAttempt(db, key, demo ? null : device, demo);

    // Both comparisons, always: constant work whichever PIN was typed.
    const matchesOwner = safeEqual(pin, ownerPin);
    const matchesStaff = safeEqual(pin, staffPin);
    const decision = decideLogin({ matchesOwner, matchesStaff, next: sanitizeNextPath(next), staffPinOnly: attempt.staffPinOnly });

    switch (decision.kind) {
      case "grant":
        await markSucceeded(db, attempt.attemptId);
        await setSessionCookie(demo ? { ...decision.session, demo: true } : decision.session);
        // The demo trusts no device: its cookie would skip a real shop's global lockout.
        if (!demo) await setTrustedDeviceCookie({ deviceId: device?.deviceId ?? randomUUID(), scope: decision.session.role });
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
