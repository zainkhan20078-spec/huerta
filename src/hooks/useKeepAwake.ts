"use client";

import { useEffect } from "react";

/** Without a touch the screen may go dark again after this long. */
export const AWAKE_MS = 10 * 60_000;

interface Lock {
  release(): Promise<void>;
}

export interface KeepAwakeDeps {
  /** null: this browser has no screen lock. */
  request: (() => Promise<Lock>) | null;
  visible: () => boolean;
}

/** Holds the screen on until 10 minutes after the last touch. Missing or refused: nothing happens. */
export function keepAwake({ request, visible }: KeepAwakeDeps) {
  let lock: Lock | null = null;
  let asking = false;
  let wanted = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const giveBack = () => {
    const held = lock;
    lock = null;
    void held?.release().catch(() => undefined);
  };
  const take = () => {
    if (!wanted || asking || lock !== null || request === null || !visible()) return;
    asking = true;
    request().then(
      (held) => {
        asking = false;
        lock = held;
        if (!wanted) giveBack();
      },
      () => {
        asking = false;
      },
    );
  };
  const touched = () => {
    wanted = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      wanted = false;
      giveBack();
    }, AWAKE_MS);
    take();
  };
  touched();
  return {
    touched,
    /** The page came back or went away: the browser drops the lock of a hidden page. */
    visibility: () => {
      lock = null;
      take();
    },
    stop: () => {
      if (timer) clearTimeout(timer);
      wanted = false;
      giveBack();
    },
  };
}

export function useKeepAwake(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const wake = "wakeLock" in navigator ? navigator.wakeLock : null;
    const awake = keepAwake({ request: wake ? () => wake.request("screen") : null, visible: () => document.visibilityState === "visible" });
    const onVisibility = () => awake.visibility();
    window.addEventListener("pointerdown", awake.touched);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pointerdown", awake.touched);
      document.removeEventListener("visibilitychange", onVisibility);
      awake.stop();
    };
  }, [active]);
}
