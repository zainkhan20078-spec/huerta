"use client";

import { useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { canLoadPages } from "@/hooks/useLeaveTill";
import { copyOf } from "@/lib/offline-pages/copy";
import { madridToday } from "@/lib/time";

const CHECK_MS = 60_000;
/** A screen left open longer than this renews itself when he comes back to it. */
const RENEW_MS = 5 * 60_000;

function subscribe(listener: () => void): () => void {
  const timer = setInterval(listener, CHECK_MS);
  document.addEventListener("visibilitychange", listener);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", listener);
  };
}

/** Today by the device: last night's open tab says "Compra para hoy" at five. `rendered`: the server's. */
export function useToday(rendered: string): string {
  return useSyncExternalStore(subscribe, () => madridToday(), () => rendered);
}

/** With signal, a screen from long ago is read again; without, it stays as it is. `hold`: a sheet is open. */
export function useRenew(asOf: string, on: boolean, hold: boolean): void {
  const router = useRouter();
  useEffect(() => {
    if (!on || hold) return;
    const back = () => {
      // PurchaseCopy sees to a page opened without a network.
      if (copyOf(asOf) !== null || document.visibilityState !== "visible" || Date.now() - Date.parse(asOf) < RENEW_MS) return;
      void canLoadPages().then((can) => can && router.refresh());
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [asOf, on, hold, router]);
}
