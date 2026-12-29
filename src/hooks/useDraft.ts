"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { z } from "zod";
import { draftKey, getBrowserDrafts } from "@/lib/offline/drafts";

const subscribe = (listener: () => void) => getBrowserDrafts().subscribe(listener);
const none = () => null;

/**
 * What was typed in one step of one day, kept on the tablet at every key:
 *   const [draft, save, clear] = useDraft(shop.id, day, "cash", CashDraftSchema);
 * null = nothing, or from a version that wrote it another way. `save` says false when the browser would not
 * store it: it stays on screen all the same. Clear it only once submit() has resolved. Give a schema that
 * is made once, outside the component.
 */
export function useDraft<S extends z.ZodType>(shopId: number, day: string | null, step: string, schema: S): [z.infer<S> | null, (draft: z.infer<S>) => boolean, () => void] {
  const key = draftKey(shopId, day, step);
  const raw = useSyncExternalStore(subscribe, () => getBrowserDrafts().get(key), none);
  const draft = useMemo(() => {
    const parsed = raw === null ? null : schema.safeParse(raw);
    return parsed?.success ? parsed.data : null;
  }, [raw, schema]);
  const save = useCallback((value: z.infer<S>) => getBrowserDrafts().set(key, value), [key]);
  const clear = useCallback(() => getBrowserDrafts().clear(key), [key]);
  return [draft, save, clear];
}
