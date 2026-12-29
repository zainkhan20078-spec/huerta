import { z } from "zod";
import { PAYMENT_METHODS, SHOP_IDS, type PaymentMethod, type ShopId } from "@/lib/contracts";
import { FEATURE_KEYS, FEATURES, KEEP_ONE, PAYMENT_FEATURE, type FeatureKey, type KeepOneRule } from "./registry";

/**
 * What is on, given the owner's overrides of the registry. Pure and client-safe: the server,
 * the till and the menu all answer from here.
 *
 * A shop's value: the owner's override for the shop, else for every shop, else the default
 * of this installation (a `baseline` row), else the registry's default.
 * A feature works when it is on and everything it requires works (in the same shop).
 * Locked features are always on; one still being built (`pending`) is off, whatever is stored. Overrides of unknown keys or shops change nothing.
 */

export const FeatureOverrideSchema = z.object({
  key: z.string(),
  /** null = every shop. */
  shop_id: z.number().int().nullable(),
  enabled: z.boolean(),
  /** Not a choice of the owner: this installation's own default (a till kept on, a demo's). */
  baseline: z.boolean().optional(),
});
export type FeatureOverride = z.infer<typeof FeatureOverrideSchema>;

/** One switch to move; `enabled: null` goes back to the default. */
export interface FeatureChange {
  key: FeatureKey;
  shop_id: ShopId | null;
  enabled: boolean | null;
}

/** A feature in one shop (`shopId` null for the features that are not per shop). */
export interface FeatureInShop {
  key: FeatureKey;
  shopId: ShopId | null;
}

export const NO_OVERRIDES: readonly FeatureOverride[] = [];

/** What stands in while the switches cannot be read and none were ever received. */
export const WHEN_UNKNOWN: readonly FeatureOverride[] = FEATURE_KEYS.filter((key) => FEATURES[key].onWhenUnknown).map((key) => ({
  key,
  shop_id: null,
  enabled: true,
  baseline: true,
}));

function find(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: number | null): boolean | undefined {
  return overrides.find((o) => !o.baseline && o.key === key && o.shop_id === shopId)?.enabled;
}

/**
 * The value a feature has here before the owner chooses. Packaged goods are for shops that charge on the tablet: where every
 * till is off they start off (DECISIONS 49). private.packaged_goods_on() says the same in SQL.
 */
export function defaultOf(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: ShopId | null = null): boolean {
  const installation = (shop: number | null) => overrides.find((o) => o.baseline && o.key === key && o.shop_id === shop)?.enabled;
  const chosen = (shopId === null ? undefined : installation(shopId)) ?? installation(null);
  return chosen ?? (key === "packaged_goods" ? SHOP_IDS.some((shop) => stored(overrides, "till", shop)) : FEATURES[key].defaultOn);
}

/** The switch as stored, before the safety net and the requirements. */
function stored(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: ShopId | null): boolean {
  const spec = FEATURES[key];
  if (spec.locked !== undefined) return true;
  const own = spec.perShop && shopId !== null ? find(overrides, key, shopId) : undefined;
  return own ?? find(overrides, key, null) ?? defaultOf(overrides, key, shopId);
}

function ruleMembers(rule: KeepOneRule): FeatureKey[] {
  return FEATURE_KEYS.filter((key) => FEATURES[key].keepOne === rule);
}

/** The rule applies in `shopId` (its `whileOn` switch is on there) and no member of it is on. */
function ruleBroken(overrides: readonly FeatureOverride[], rule: KeepOneRule, shopId: ShopId): boolean {
  return stored(overrides, KEEP_ONE[rule].whileOn, shopId) && ruleMembers(rule).every((key) => !stored(overrides, key, shopId));
}

/**
 * The switch itself (what the menu shows). Safety net: should the database ever hold a state
 * the menu refuses (a till on with no payment method), that rule's switches read as their
 * default, so a bad row can never stop a sale.
 */
export function switchValue(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: ShopId | null): boolean {
  const spec = FEATURES[key];
  const value = stored(overrides, key, shopId);
  if (!value && spec.keepOne !== undefined && shopId !== null && ruleBroken(overrides, spec.keepOne, shopId)) return defaultOf(overrides, key, shopId);
  return value;
}

/**
 * Whether the feature works. Without a shop, a per-shop feature counts as on when it works
 * in at least one shop.
 */
export function isOn(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: ShopId | null = null): boolean {
  const spec = FEATURES[key];
  if (spec.pending) return false;
  if (spec.perShop && shopId === null) return SHOP_IDS.some((shop) => isOn(overrides, key, shop));
  if (!switchValue(overrides, key, shopId)) return false;
  return (spec.requires ?? []).every((dependency) => isOn(overrides, dependency, shopId));
}

/** The payment methods the till of `shopId` offers, in the usual order. */
export function paymentMethodsOn(overrides: readonly FeatureOverride[], shopId: ShopId): PaymentMethod[] {
  return PAYMENT_METHODS.filter((method) => isOn(overrides, PAYMENT_FEATURE[method], shopId));
}

/** The shops a feature is switched in: each shop, or one shared switch (null). */
export function scopesOf(key: FeatureKey): Array<ShopId | null> {
  return FEATURES[key].perShop ? [...SHOP_IDS] : [null];
}

export function applyChanges(overrides: readonly FeatureOverride[], changes: readonly FeatureChange[]): FeatureOverride[] {
  const next = overrides.filter((o) => o.baseline || !changes.some((c) => c.key === o.key && c.shop_id === o.shop_id));
  for (const c of changes) {
    if (c.enabled !== null) next.push({ key: c.key, shop_id: c.shop_id, enabled: c.enabled });
  }
  return next;
}

/** Switching a till on with no payment method (or nothing to weigh with) switches one on with it. */
export function keepOneAdditions(overrides: readonly FeatureOverride[], changes: readonly FeatureChange[]): FeatureChange[] {
  const next = applyChanges(overrides, changes);
  return (Object.keys(KEEP_ONE) as KeepOneRule[]).flatMap((rule) =>
    SHOP_IDS.filter((shop) => {
      const turnsOn = changes.some((c) => c.key === KEEP_ONE[rule].whileOn && (c.shop_id === shop || c.shop_id === null) && c.enabled !== false);
      return turnsOn && ruleBroken(next, rule, shop);
    }).map((shop) => ({ key: ruleMembers(rule)[0], shop_id: shop, enabled: true })),
  );
}

/** One change of the owner, as the history has it. */
export interface PastChange {
  id: number;
  key: string;
  shop_id: number | null;
  /** What was stored before it; null = the default. */
  old_enabled: boolean | null;
  changed_at: string;
}

/** The overrides as they were at `at`: every later change is taken back, the newest first. */
export function overridesAt(overrides: readonly FeatureOverride[], changes: readonly PastChange[], at: Date): FeatureOverride[] {
  let past = [...overrides];
  for (const c of [...changes].sort((a, b) => b.id - a.id)) {
    if (Date.parse(c.changed_at) <= at.getTime()) continue;
    past = past.filter((o) => o.baseline || o.key !== c.key || o.shop_id !== c.shop_id);
    if (c.old_enabled !== null) past.push({ key: c.key, shop_id: c.shop_id, enabled: c.old_enabled });
  }
  return past;
}

export interface ChangeProblem {
  code: string;
  /** Spanish, shown to the owner. */
  message: string;
}

/** Why `changes` may not be applied to `overrides`, or null when they may. */
export function changeProblem(overrides: readonly FeatureOverride[], changes: readonly FeatureChange[]): ChangeProblem | null {
  for (const change of changes) {
    const spec = FEATURES[change.key];
    if (spec.locked !== undefined) return { code: "FEATURE_LOCKED", message: `«${spec.name}» no se puede apagar.` };
    if (!spec.perShop && change.shop_id !== null) return { code: "FEATURE_NOT_PER_SHOP", message: `«${spec.name}» es igual en todas las tiendas.` };
    if (spec.perShop && change.shop_id === null && change.enabled !== null) {
      return { code: "FEATURE_SHOP_REQUIRED", message: `«${spec.name}» se cambia tienda a tienda.` };
    }
  }
  const next = applyChanges(overrides, changes);
  for (const rule of Object.keys(KEEP_ONE) as KeepOneRule[]) {
    // Refused only when the change is what breaks the rule, so a broken row can still be repaired.
    if (SHOP_IDS.some((shop) => ruleBroken(next, rule, shop) && !ruleBroken(overrides, rule, shop))) {
      return { code: KEEP_ONE[rule].code, message: KEEP_ONE[rule].reason };
    }
  }
  return null;
}

/** Features that work now and would stop working, besides the ones `changes` switches itself. */
export function alsoStopped(overrides: readonly FeatureOverride[], changes: readonly FeatureChange[]): FeatureInShop[] {
  const next = applyChanges(overrides, changes);
  const changed = new Set(changes.map((c) => c.key));
  return FEATURE_KEYS.filter((key) => !changed.has(key)).flatMap((key) =>
    scopesOf(key)
      .filter((shopId) => isOn(overrides, key, shopId) && !isOn(next, key, shopId))
      .map((shopId) => ({ key, shopId })),
  );
}

/** What `key` needs and is switched off in `shopId` (requirements of requirements first). */
export function missingRequirements(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: ShopId | null): FeatureInShop[] {
  return (FEATURES[key].requires ?? []).flatMap((dependency) => {
    const shop = FEATURES[dependency].perShop ? shopId : null;
    const deeper = missingRequirements(overrides, dependency, shop);
    return switchValue(overrides, dependency, shop) ? deeper : [...deeper, { key: dependency, shopId: shop }];
  });
}
