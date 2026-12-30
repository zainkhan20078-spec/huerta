"use client";

import { useEffect, useSyncExternalStore } from "react";
import { copyOf, keepsCopies, onOutdated, renewCopy, setKeeping, startWorker, stopOffline } from "@/lib/offline-pages/copy";
import { CLOCK_ANSWER, WORKER_ALLOWED, type CopyMeta } from "@/lib/offline-pages/worker";

/** After the page has settled, and after a change: one more may follow. */
const SETTLE_MS = 1_500;
const RENEW_MS = 5 * 60_000;
/** A copy that could not be made is tried again sooner. */
const RETRY_MS = 30_000;

/**
 * Keeps the device's copy of `address` as new as the page: at opening, every 5 minutes, when the network returns, and
 * when `changed` changes (prices) or something was saved (copyOutdated). `on` false: removes every copy and the worker.
 * Returns whether copies are kept.
 */
export function useKeepCopy(address: string, on: boolean, changed = ""): boolean {
  // Files keep their names in development, and an old one would be handed out for a new one.
  const keeps = on && WORKER_ALLOWED && process.env.NODE_ENV === "production";

  useEffect(() => {
    setKeeping(keeps);
    // The answer to "¿Qué hora es?" (worker.ts) holds for one opening: a page that came from the server must not carry it on.
    if (window.location.search.startsWith(`?${CLOCK_ANSWER}=`)) window.history.replaceState(null, "", window.location.pathname);
    if (!keeps) void stopOffline();
    else void startWorker();
  }, [keeps]);

  useEffect(() => {
    // Also when the server has said since that nothing is to be kept: the switch, or a release with the brake on.
    if (!keeps || !keepsCopies()) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    const renew = async () => {
      const result = document.visibilityState === "hidden" ? "failed" : await renewCopy(address);
      if (!over && result !== "off") plan(result === "failed" ? RETRY_MS : RENEW_MS);
    };
    const plan = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void renew(), ms);
    };
    const soon = () => plan(SETTLE_MS);
    soon();
    const off = onOutdated(soon);
    window.addEventListener("online", soon);
    return () => {
      over = true;
      clearTimeout(timer);
      off();
      window.removeEventListener("online", soon);
    };
  }, [keeps, address, changed]);

  return keeps;
}

const never = () => () => undefined;

/** The copy that what is on the screen came with (copyOf), null while drawing on the server and in the first render. */
export function useCopyOf(drawn: string | undefined): CopyMeta | null {
  return useSyncExternalStore(
    never,
    () => copyOf(drawn),
    () => null,
  );
}
