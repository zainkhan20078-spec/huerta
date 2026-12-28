import "server-only";
import { connection } from "next/server";
import { cache } from "react";
import { z } from "zod";
import { isShopId, type ShopId } from "@/lib/contracts";
import { isDemoMode } from "@/lib/demo/config";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { isPublicDemoRequested } from "@/lib/public-demo/config";
import { isPublicDemo } from "@/lib/public-demo/state";
import { visitorSettingsStore } from "@/lib/public-demo/visitor-switches";
import { readRows } from "@/lib/supabase/read";
import { callRpc, rpcAppError } from "@/lib/supabase/rpc-errors";
import { getServiceClient, type ServiceClient } from "@/lib/supabase/server";
import { DbInt } from "@/lib/supabase/values";
import { FEATURES, isFeatureKey, type FeatureKey } from "./registry";
import { changeProblem, demoDefaults, FeatureOverrideSchema, isOn, WHEN_UNKNOWN, type FeatureChange, type FeatureOverride } from "./resolve";

/**
 * Server side of the feature switches.
 *
 *   await requireFeature("waste", shopId);        // routes and actions: 403 FEATURE_OFF
 *   if (await featureOn("nightly_report")) …      // jobs and messages
 *
 * Reading never fails: when the database cannot say, the last switches read by this server
 * are used, and before any were read, the registry's defaults (with the till on).
 */

export interface FeatureMenu {
  /** Changes of the switches so far; a write names the revision it was decided on. */
  revision: number;
  overrides: FeatureOverride[];
  /** Newest first. */
  changes: FeatureLogEntry[];
}

export interface FeatureLogEntry {
  id: number;
  key: string;
  shop_id: number | null;
  old_enabled: boolean | null;
  /** null = back to the default. */
  new_enabled: boolean | null;
  changed_by: string;
  /** Short id of the device it was done from. */
  changed_from: string | null;
  changed_at: string;
}

export interface FeatureActor {
  by: string;
  from: string | null;
}

/**
 * Where the switches are kept: the database, or in the public demo each visitor's own browser
 * (src/lib/public-demo/visitor-switches.ts). No caller reads or writes switches any other way.
 */
export interface SettingsStore {
  /** A demo's defaults: they win over the stored defaults, and the owner's choices win over both. */
  defaults(): FeatureOverride[];
  /** What this viewer sees on top of the overrides everyone shares. */
  forViewer(shared: readonly FeatureOverride[]): Promise<FeatureOverride[]>;
  /** The menu: revision, this viewer's overrides and their newest changes. Throws. */
  readMenu(historyLimit: number): Promise<FeatureMenu>;
  /** Applies `changes` if the revision is still `expectedRevision` (SETTINGS_CONFLICT otherwise). */
  write(changes: readonly FeatureChange[], expectedRevision: number, actor: FeatureActor): Promise<void>;
}

/** The last shared overrides read from the database by this server. */
let lastRead: FeatureOverride[] | null = null;

const OverrideRowsSchema = z.array(FeatureOverrideSchema);

const MenuSchema = z.object({
  revision: DbInt,
  overrides: OverrideRowsSchema,
  changes: z.array(
    z.object({
      id: DbInt,
      key: z.string(),
      shop_id: DbInt.nullable(),
      old_enabled: z.boolean().nullable(),
      new_enabled: z.boolean().nullable(),
      changed_by: z.string(),
      changed_from: z.string().nullable(),
      changed_at: z.string(),
    }),
  ),
});

const StateSchema = z.object({ overrides: OverrideRowsSchema });

/** The overrides everyone shares. Throws when they cannot be read. */
async function readShared(client: ServiceClient): Promise<FeatureOverride[]> {
  const result = await client.from("feature_settings").select("key, shop_id, enabled, baseline");
  lastRead = readRows("feature_settings", OverrideRowsSchema, result);
  return lastRead;
}

function databaseSettingsStore(client: () => ServiceClient): SettingsStore {
  return {
    defaults: () => (isDemoMode() ? demoDefaults() : []),
    async forViewer(shared) {
      return [...shared];
    },
    async readMenu(historyLimit) {
      return callRpc(client(), "feature_settings_snapshot", { p_history: historyLimit }, MenuSchema);
    },
    async write(changes, expectedRevision, actor) {
      const state = await callRpc(
        client(),
        "set_feature_settings",
        {
          p_changes: changes.map((c) => ({ key: c.key, shop_id: c.shop_id, enabled: c.enabled })),
          p_expected_revision: expectedRevision,
          p_changed_by: actor.by,
          ...(actor.from ? { p_changed_from: actor.from } : {}),
        },
        StateSchema,
      );
      lastRead = state.overrides;
    },
  };
}

/** Throws only in the public demo, when its marker cannot be read. */
async function settingsStore(): Promise<SettingsStore> {
  return (await isPublicDemo()) ? visitorSettingsStore() : databaseSettingsStore(getServiceClient);
}

/**
 * What this viewer sees for shared overrides that arrived with other data (the till's stock
 * poll), with a demo's defaults. `undefined` = the database could not say: the last ones
 * read, then what stands in when nothing is known.
 */
export async function viewerOverrides(shared: readonly FeatureOverride[] | undefined): Promise<FeatureOverride[]> {
  if (shared !== undefined) lastRead = [...shared];
  const rows = shared ?? lastRead ?? WHEN_UNKNOWN;
  try {
    const store = await settingsStore();
    return [...store.defaults(), ...(await store.forViewer(rows))];
  } catch (err) {
    log.warn("features.viewer_unavailable", {}, err);
    // The public demo's marker could not be read: its tills must not blink off meanwhile.
    return [...(isPublicDemoRequested() ? demoDefaults() : []), ...rows];
  }
}

/** The overrides for this request. Never throws (see the fallbacks above). */
export async function loadFeatureOverrides(db?: ServiceClient): Promise<FeatureOverride[]> {
  let shared: FeatureOverride[] | undefined;
  try {
    shared = await readShared(db ?? getServiceClient());
  } catch (err) {
    log.warn("features.settings_unavailable", { using: lastRead === null ? "defaults" : "last_read" }, err);
  }
  return viewerOverrides(shared);
}

/** loadFeatureOverrides() once per page render, shared by the layout and the page. */
export const pageFeatureOverrides = cache(async () => {
  await connection(); // per request: never read, or frozen into a page, while building
  return loadFeatureOverrides();
});

export async function featureOn(key: FeatureKey, shopId: ShopId | null = null): Promise<boolean> {
  return isOn(await loadFeatureOverrides(), key, shopId);
}

export function featureOffError(key: FeatureKey): AppError {
  return new AppError(403, "FEATURE_OFF", `«${FEATURES[key].name}» está apagada en Funciones.`);
}

/** 403 FEATURE_OFF unless the feature works (in `shopId`, for a per-shop one). */
export async function requireFeature(key: FeatureKey, shopId: ShopId | null = null): Promise<void> {
  if (!(await featureOn(key, shopId))) throw featureOffError(key);
}

// ---------------------------------------------------------------------------
// Writing (the owner's actions). The caller has already required the owner.
// ---------------------------------------------------------------------------

async function write(store: SettingsStore, changes: readonly FeatureChange[], menu: FeatureMenu, expectedRevision: number, actor: FeatureActor): Promise<void> {
  if (menu.revision !== expectedRevision) throw rpcAppError("SETTINGS_CONFLICT");
  if (changes.length === 0) return;
  // The rules are checked against the revision being written: the database refuses any other.
  const problem = changeProblem([...store.defaults(), ...menu.overrides], changes);
  if (problem) throw new AppError(422, problem.code, problem.message);
  await store.write(changes, expectedRevision, actor);
}

/** The menu "Funciones": revision, overrides (with the installation's and a demo's defaults) and recent changes. Throws. */
export async function loadFeatureMenu(historyLimit: number): Promise<FeatureMenu> {
  const store = await settingsStore();
  const menu = await store.readMenu(historyLimit);
  return { ...menu, overrides: [...store.defaults(), ...menu.overrides] };
}

export async function changeFeatures(changes: readonly FeatureChange[], expectedRevision: number, actor: FeatureActor): Promise<void> {
  const store = await settingsStore();
  await write(store, changes, await store.readMenu(0), expectedRevision, actor);
}

/** Removes every choice of the owner. The installation's defaults and rows of unknown keys stay. */
export async function restoreDefaultFeatures(expectedRevision: number, actor: FeatureActor): Promise<void> {
  const store = await settingsStore();
  const menu = await store.readMenu(0);
  const changes = menu.overrides.flatMap((o): FeatureChange[] => {
    if (o.baseline || !isFeatureKey(o.key) || FEATURES[o.key].locked !== undefined) return [];
    if (o.shop_id !== null && !isShopId(o.shop_id)) return [];
    return [{ key: o.key, shop_id: o.shop_id, enabled: null }];
  });
  await write(store, changes, menu, expectedRevision, actor);
}
