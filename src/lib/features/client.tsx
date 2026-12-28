"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { z } from "zod";
import type { ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import type { FeatureKey } from "./registry";
import { FeatureOverrideSchema, isOn, WHEN_UNKNOWN, type FeatureOverride } from "./resolve";

/**
 * Client side of the feature switches. A screen provides the overrides it was rendered
 * with; components ask `useFeature("waste")`. Without a provider nothing is known, so
 * nothing is taken away. What a switch turns off is refused by the server too: this only
 * shows it.
 */

interface FeatureScope {
  overrides: readonly FeatureOverride[];
  shopId: ShopId | null;
}

const FeatureContext = createContext<FeatureScope>({ overrides: WHEN_UNKNOWN, shopId: null });

export function FeaturesProvider({ overrides, shopId = null, children }: { overrides: readonly FeatureOverride[]; shopId?: ShopId | null; children: ReactNode }) {
  const scope = useMemo(() => ({ overrides, shopId }), [overrides, shopId]);
  return <FeatureContext value={scope}>{children}</FeatureContext>;
}

/** `on(key)` for the provider's shop; `on(key, null)` = in any shop. */
export function useFeatures(): (key: FeatureKey, shopId?: ShopId | null) => boolean {
  const scope = useContext(FeatureContext);
  return useCallback((key: FeatureKey, shopId: ShopId | null = scope.shopId) => isOn(scope.overrides, key, shopId), [scope]);
}

export function useFeature(key: FeatureKey, shopId?: ShopId | null): boolean {
  return useFeatures()(key, shopId);
}

// ---------------------------------------------------------------------------
// The till
// ---------------------------------------------------------------------------

/** The last switches this device received, for a till that starts while they cannot be read. */
const STORAGE_KEY = "fruterias.features";
const RememberedSchema = z.array(FeatureOverrideSchema);
let remembered: { raw: string | null; value: FeatureOverride[] | undefined } = { raw: null, value: undefined };

function readRemembered(): FeatureOverride[] | undefined {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    // The same text gives the same array, as useSyncExternalStore requires.
    if (raw !== remembered.raw) {
      remembered = { raw, value: raw === null ? undefined : RememberedSchema.safeParse(JSON.parse(raw)).data };
    }
    return remembered.value;
  } catch (err) {
    log.warn("features.remembered_unreadable", {}, err);
    return undefined;
  }
}

function subscribeNothing(): () => void {
  return () => {};
}

/**
 * The switches the till acts on: `received` (undefined = the server could not say), else what
 * this device remembers, else what stands in when nothing is known (the till on, so a
 * failure never stops a sale). While `holding` (a ticket or a confirmation is
 * open) the till keeps the ones it has.
 */
export function useTillFeatures(received: readonly FeatureOverride[] | undefined, holding: boolean): readonly FeatureOverride[] {
  const saved = useSyncExternalStore(subscribeNothing, readRemembered, () => undefined);
  const latest = received ?? saved ?? WHEN_UNKNOWN;
  const [applied, setApplied] = useState(latest);
  // Adjusted during render (react.dev, "You Might Not Need an Effect"): no frame shows stale switches.
  if (!holding && applied !== latest) setApplied(latest);

  useEffect(() => {
    if (received === undefined) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(received));
    } catch (err) {
      log.warn("features.remember_failed", {}, err);
    }
  }, [received]);

  return holding ? applied : latest;
}
