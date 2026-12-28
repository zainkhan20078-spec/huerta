import "server-only";
import { connection } from "next/server";
import { cache } from "react";
import { z } from "zod";
import { isShopId, type ShopId } from "@/lib/contracts";
import { isDemoMode } from "@/lib/demo/config";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { isPublicDemo } from "@/lib/public-demo/config";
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
 * are used, and before any were read, the registry's defaults (with the till on). Only the public
 * demo fails: it has nothing to go by, because every visitor has switches of their own.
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

/** The last overrides read from the database by this server. */
let lastRead: FeatureOverride[] | null = null;

function remember(overrides: readonly FeatureOverride[]): void {
  // In the public demo every visitor has switches of their own: never one visitor's for another.
  if (!isPublicDemo()) lastRead = [...overrides];
}

/**
 * The local demo's defaults (docs/DEMO.md): they win over the stored defaults, and the owner's
 * choices win over both. The public demo has its own stored in its database.
 */
const localDemoDefaults = (): FeatureOverride[] => (isDemoMode() ? demoDefaults() : []);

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

/** Throws when the stored overrides cannot be read. */
async function readStored(client: ServiceClient): Promise<FeatureOverride[]> {
  return readRows("feature_settings", OverrideRowsSchema, await client.from("feature_settings").select("key, shop_id, enabled, baseline"));
}

/** The menu: revision, stored overrides and their newest changes. Throws. */
function readMenu(historyLimit: number): Promise<FeatureMenu> {
  return callRpc(getServiceClient(), "feature_settings_snapshot", { p_history: historyLimit }, MenuSchema);
}

/**
 * The overrides in force for stored ones that arrived with other data (the till's stock poll).
 * `undefined` = the database could not say: the last ones read, then what stands in when
 * nothing is known.
 */
export function overridesInForce(stored: readonly FeatureOverride[] | undefined): FeatureOverride[] {
  if (stored !== undefined) remember(stored);
  return [...localDemoDefaults(), ...(stored ?? lastRead ?? WHEN_UNKNOWN)];
}

/** The overrides for this request. In a shop it never throws (see the fallbacks above). */
export async function loadFeatureOverrides(db?: ServiceClient): Promise<FeatureOverride[]> {
  let stored: FeatureOverride[] | undefined;
  try {
    stored = await readStored(db ?? getServiceClient());
  } catch (err) {
    if (isPublicDemo()) throw err;
    log.warn("features.settings_unavailable", { using: lastRead === null ? "defaults" : "last_read" }, err);
  }
  return overridesInForce(stored);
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

async function write(changes: readonly FeatureChange[], menu: FeatureMenu, expectedRevision: number, actor: FeatureActor): Promise<void> {
  if (menu.revision !== expectedRevision) throw rpcAppError("SETTINGS_CONFLICT");
  if (changes.length === 0) return;
  // The rules are checked against the revision being written: the database refuses any other.
  const problem = changeProblem([...localDemoDefaults(), ...menu.overrides], changes);
  if (problem) throw new AppError(422, problem.code, problem.message);
  const state = await callRpc(
    getServiceClient(),
    "set_feature_settings",
    {
      p_changes: changes.map((c) => ({ key: c.key, shop_id: c.shop_id, enabled: c.enabled })),
      p_expected_revision: expectedRevision,
      p_changed_by: actor.by,
      ...(actor.from ? { p_changed_from: actor.from } : {}),
    },
    StateSchema,
  );
  remember(state.overrides);
}

/** The menu "Funciones": revision, overrides (with the installation's and the local demo's defaults) and recent changes. Throws. */
export async function loadFeatureMenu(historyLimit: number): Promise<FeatureMenu> {
  const menu = await readMenu(historyLimit);
  return { ...menu, overrides: [...localDemoDefaults(), ...menu.overrides] };
}

export async function changeFeatures(changes: readonly FeatureChange[], expectedRevision: number, actor: FeatureActor): Promise<void> {
  await write(changes, await readMenu(0), expectedRevision, actor);
}

/** Removes every choice of the owner. The installation's defaults and rows of unknown keys stay. */
export async function restoreDefaultFeatures(expectedRevision: number, actor: FeatureActor): Promise<void> {
  const menu = await readMenu(0);
  const changes = menu.overrides.flatMap((o): FeatureChange[] => {
    if (o.baseline || !isFeatureKey(o.key) || FEATURES[o.key].locked !== undefined) return [];
    if (o.shop_id !== null && !isShopId(o.shop_id)) return [];
    return [{ key: o.key, shop_id: o.shop_id, enabled: null }];
  });
  await write(changes, menu, expectedRevision, actor);
}
