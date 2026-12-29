"use client";

import { useSyncExternalStore } from "react";

/** Below sm, or a window 480 px high or less (globals.css, "low"): the till's header has no room for more keys. */
const SMALL = "(width < 40rem), (height <= 30rem)";

function subscribe(listener: () => void): () => void {
  const query = window.matchMedia(SMALL);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(SMALL).matches, () => false);
}
