"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * A value that clears itself after `durationMs` (inline notices, "Cobrado" confirmations,
 * card flash). Showing a new value restarts the timer. No refs, no setState in effect bodies.
 */
export function useTransient<T>(durationMs: number): [T | null, (value: T, ms?: number) => void, () => void] {
  const [entry, setEntry] = useState<{ value: T; ms?: number } | null>(null);

  useEffect(() => {
    if (!entry) return;
    const timer = setTimeout(() => setEntry(null), entry.ms ?? durationMs);
    return () => clearTimeout(timer);
  }, [entry, durationMs]);

  // A fresh wrapper object per call so showing the same value twice restarts the timer.
  const show = useCallback((value: T, ms?: number) => setEntry({ value, ms }), []);
  const clear = useCallback(() => setEntry(null), []);
  return [entry ? entry.value : null, show, clear];
}
