"use client";

import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import type { z } from "zod";
import { draftKey, getBrowserDrafts } from "@/lib/offline/drafts";

const subscribe = (listener: () => void) => getBrowserDrafts().subscribe(listener);
const NONE: readonly unknown[] = [];
const none = () => NONE;

/**
 * The drafts of several steps of one day at once (useDraft() is one of them): in the order of `steps`, null where
 * nothing was typed or it cannot be read. Give a list that is made once.
 */
export function useDrafts(shopId: number, day: string, steps: readonly { id: string; draftSchema: z.ZodType }[]): readonly unknown[] {
  const last = useRef<readonly unknown[]>(NONE);
  const read = useCallback(() => {
    const now = steps.map((s) => getBrowserDrafts().get(draftKey(shopId, day, s.id)));
    // The same list until one of them changes, as useSyncExternalStore needs.
    if (now.length !== last.current.length || now.some((raw, i) => raw !== last.current[i])) last.current = now;
    return last.current;
  }, [shopId, day, steps]);
  const raw = useSyncExternalStore(subscribe, read, none);
  return useMemo(
    () =>
      steps.map((s, i) => {
        const parsed = raw[i] == null ? null : s.draftSchema.safeParse(raw[i]);
        return parsed?.success ? parsed.data : null;
      }),
    [raw, steps],
  );
}
