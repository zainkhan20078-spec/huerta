"use client";

import { useEffect, useState } from "react";
import { useFeature } from "@/lib/features/client";
import { COPIES } from "@/lib/offline-pages/worker";

/** What is said without a network. Where this till opens again without one, the screen may be closed. */
export function offlineNote(stored: boolean): string {
  return stored
    ? "Sin conexión. Lo apuntado está guardado en la tablet y se envía cuando vuelva la red."
    : "Sin conexión. No cierres esta pantalla: lo apuntado está guardado en la tablet.";
}

/** Whether "Abrir sin red" is on and this till's page is on the device now. Looked at when the network goes. */
export function useTillStored(shopId: number, offline: boolean): boolean {
  const on = useFeature("offline_pages");
  const [stored, setStored] = useState(false);
  useEffect(() => {
    if (!on || !offline || typeof caches === "undefined") return;
    let over = false;
    void caches
      .match(`/pos/${shopId}`, { cacheName: COPIES, ignoreVary: true })
      // A device that cannot say keeps the careful words.
      .then((page) => !over && setStored(page !== undefined))
      .catch(() => undefined);
    return () => {
      over = true;
    };
  }, [on, offline, shopId]);
  return on && stored;
}
