"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { InEnglish } from "./InEnglish";
import { onSignInChange, signInNow, signInOver } from "./sign-in-wait";

/** A sign-in that takes this long is probably a server that has just started. */
const LATE_MS = 2_000;
const LOOK_MS = 200;

/**
 * Public demo: says why a sign-in takes long, from the press of the PIN until the screen it leads to
 * has arrived (its loading.tsx, made of Blank, still counts as waiting). It lies over the page, so nothing
 * moves: at the foot, under the keypad, and at the top of a screen too short to have room there.
 */
export function SignInWait() {
  const signIn = useSyncExternalStore(onSignInChange, signInNow, () => null);
  const [late, setLate] = useState<number | null>(null);

  useEffect(() => {
    if (!signIn) return;
    const look = () => {
      const path = window.location.pathname;
      const loading = path === signIn.to?.split("?")[0] && document.querySelector("[data-blank]") !== null;
      if (path !== "/login" && !loading) signInOver();
      else if (Date.now() - signIn.since >= LATE_MS) setLate(signIn.since);
    };
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [signIn]);

  // The region is always there, and filled once for each sign-in: a screen reader reads it once.
  return (
    <div role="status" className="pointer-events-none fixed inset-x-3 top-[calc(var(--demo-strip,0px)+0.25rem)] z-50 flex justify-center text-center [@media(min-height:48rem)]:top-auto [@media(min-height:48rem)]:bottom-2">
      {signIn && late === signIn.since && (
        <div className="rounded-key border border-line bg-surface px-4 py-2 shadow-key">
          <p className="font-semibold text-balance">La demo puede estar arrancando. Unos segundos más.</p>
          <InEnglish>The demo may be starting. A few more seconds.</InEnglish>
        </div>
      )}
    </div>
  );
}
