"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ShopId } from "@/lib/contracts";
import { EMPTY_OUTBOX, getBrowserOutbox, type Outbox, type OutboxSnapshot } from "@/lib/offline/outbox";

const TICK_MS = 15_000;

const subscribe = (listener: () => void) => getBrowserOutbox().subscribe(listener);
const getSnapshot = (): OutboxSnapshot => getBrowserOutbox().getSnapshot();
const getServerSnapshot = (): OutboxSnapshot => EMPTY_OUTBOX;

/**
 * The tablet's outbox for this till's shop, and what makes it send: the till coming on screen (after the PIN
 * too), "online", the screen lighting up, every 15 s. When the screen goes dark or the till is left, what was
 * held for "Deshacer" goes. A new object whenever something changes; its answers are always of this moment.
 */
export function useOutbox(shopId: ShopId): Outbox {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    const outbox = getBrowserOutbox();
    void outbox.resume();
    const onOnline = () => void outbox.run("force");
    const onLeave = () => void outbox.releaseHeld();
    const onVisibility = () => (document.visibilityState === "visible" ? outbox.tick() : onLeave());
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onLeave);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = setInterval(() => outbox.tick(), TICK_MS);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(timer);
      onLeave();
    };
  }, []);

  return useMemo(() => {
    // Nothing read yet: on the server, and in the first render, which must be the same.
    const empty = snapshot === EMPTY_OUTBOX;
    const live = () => getBrowserOutbox().forShop(shopId);
    return {
      submit: (entry) => live().submit(entry),
      undo: (id) => live().undo(id),
      revise: (id, payload, label) => live().revise(id, payload, label),
      retry: (id) => live().retry(id),
      remove: (id) => live().remove(id),
      entries: (kind, day) => (empty ? [] : live().entries(kind, day)),
      all: () => (empty ? [] : live().all()),
      previewCount: (day, payload) => live().previewCount(day, payload),
      get unsent() {
        return empty ? 0 : live().unsent;
      },
      get status() {
        return empty ? EMPTY_OUTBOX : live().status;
      },
    };
  }, [shopId, snapshot]);
}
