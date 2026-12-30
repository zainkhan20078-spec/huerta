"use client";

import { useCallback, useSyncExternalStore } from "react";
import { z } from "zod";
import { TICKS_PREFIX } from "@/lib/client/owner-keys";
import { log } from "@/lib/log";

/**
 * What has already been bought, ticked at the market and kept on this phone per day of purchase:
 * it needs no signal and survives a reload.
 */

const PREFIX = TICKS_PREFIX;
const KEPT_DAYS = 7;
const TicksSchema = z.array(z.string());
const NONE: readonly string[] = [];

const listeners = new Set<() => void>();
/** The last text read per day and its value: the same text gives the same array, as React requires. */
const cache = new Map<string, { raw: string | null; value: readonly string[] }>();

function read(day: string): readonly string[] {
  try {
    const raw = window.localStorage.getItem(PREFIX + day);
    const known = cache.get(day);
    if (known && known.raw === raw) return known.value;
    const value = raw === null ? NONE : (TicksSchema.safeParse(JSON.parse(raw)).data ?? NONE);
    cache.set(day, { raw, value });
    return value;
  } catch (err) {
    log.warn("purchase.ticks_unreadable", {}, err);
    return NONE;
  }
}

function write(day: string, ids: readonly string[]): void {
  try {
    window.localStorage.setItem(PREFIX + day, JSON.stringify(ids));
    const days = Object.keys(window.localStorage).filter((key) => key.startsWith(PREFIX));
    for (const old of days.sort().slice(0, -KEPT_DAYS)) window.localStorage.removeItem(old);
  } catch (err) {
    log.warn("purchase.ticks_not_kept", {}, err);
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useTicks(day: string): { ticked: ReadonlySet<string>; toggle: (id: string) => void } {
  const ids = useSyncExternalStore(subscribe, () => read(day), () => NONE);
  const toggle = useCallback((id: string) => write(day, read(day).includes(id) ? read(day).filter((t) => t !== id) : [...read(day), id]), [day]);
  return { ticked: new Set(ids), toggle };
}
