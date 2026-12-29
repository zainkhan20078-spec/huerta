"use client";

import { useCallback, useEffect, useRef } from "react";

/** So long a key that has just appeared hears nothing: the second tap of a double tap was meant for what was there before. */
export const DEAF_MS = 400;

/**
 * For the keys of a screen that has just taken another's place. Give each handler to it:
 *   const awake = useDeaf(screen);  <Button onClick={awake(save)}>
 * `screen`: what is shown; whenever it changes the keys are deaf again, and after each press: a double tap acts
 * once. It goes by when the finger came, not by
 * when a busy tablet got round to it.
 */
export function useDeaf(screen: unknown = null): (action: () => void) => (event: { timeStamp: number }) => void {
  // Not on screen yet: later than any tap.
  const since = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    since.current = performance.now();
  }, [screen]);
  return useCallback(
    (action) => (event) => {
      if (event.timeStamp - since.current < DEAF_MS) return;
      since.current = event.timeStamp;
      action();
    },
    [],
  );
}
