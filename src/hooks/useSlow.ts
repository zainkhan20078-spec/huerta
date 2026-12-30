"use client";

import { useEffect, useState } from "react";

/** Storing on the tablet takes a moment; from here on people wonder, and tap again. */
const SLOW_MS = 2_000;

/** What is said then. There is no limit after which they could do it a second time: the first may still be stored. */
export const STORING_SALE = "Guardando la venta en esta tablet. No la cobres otra vez.";
export const STORING_ENTRY = "Guardando en esta tablet. No lo apuntes otra vez.";

/** True once `busy` has lasted that long. */
export function useSlow(busy: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [busy]);
  return busy && slow;
}
