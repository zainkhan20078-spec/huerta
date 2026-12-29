import { shopsObject } from "@/lib/admin/shop-words";
import { isShopId, type ShopId } from "@/lib/contracts";
import { formatDateMadrid, formatTimeMadrid, madridToday } from "@/lib/time";
import { FEATURE_GROUPS, FEATURE_KEYS, FEATURES, isFeatureKey, type FeatureKey } from "./registry";
import {
  alsoStopped,
  applyChanges,
  changeProblem,
  defaultOf,
  isOn,
  keepOneAdditions,
  missingRequirements,
  scopesOf,
  switchValue,
  type FeatureChange,
  type FeatureInShop,
  type FeatureOverride,
} from "./resolve";

/** The words and decisions of the menu "Funciones". Pure, so they are tested without a screen. */

export type ShopNames = (shopId: ShopId) => string;

/** The short id of a device that the change history shows. */
export function deviceRef(deviceId: string): string {
  return deviceId.slice(0, 8);
}

export function featureLabel(key: FeatureKey, shopId: ShopId | null, shopName: ShopNames): string {
  return shopId === null || !FEATURES[key].perShop ? FEATURES[key].name : `${FEATURES[key].name} (${shopName(shopId)})`;
}

function plain(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Every typed word appears in the name, the description or the group, accents aside. */
export function matchesSearch(key: FeatureKey, query: string): boolean {
  const spec = FEATURES[key];
  const group = FEATURE_GROUPS.find((g) => g.id === spec.group)?.label ?? "";
  const haystack = plain(`${spec.name} ${spec.description} ${group}`);
  return plain(query)
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

/** What moving one switch would do, and whether the owner is asked first. */
export interface ChangePlan {
  key: FeatureKey;
  shopId: ShopId | null;
  enabled: boolean;
  /** Everything that is written: the switch, and what it needs switched on with it. */
  changes: FeatureChange[];
  confirm: boolean;
  title: string;
  stops: string[];
  keeps: string[];
  alsoOn: string[];
  /** What to know before confirming. */
  notes: string[];
  /** How it reaches the tablets, when it does: nothing to worry about, so it is not a note. */
  onTablets: string | null;
  /** Shown once saved. */
  done: string;
}

/** What the owner reads before turning a till off where the scales' totals are typed. */
function tillOffWithTotals(counts: boolean): string[] {
  return [
    `Quien esté cobrando termina su ticket antes. Al cerrar, apunta el total de cada balanza. Sin las ventas producto a producto, Huerta no sabe cuánto queda de cada cosa${counts ? " hasta que se cuente" : ""}.`,
    "Mejor con la tienda cerrada: si hoy ya se ha cobrado en la tablet, el total de hoy solo lo puedes apuntar tú.",
  ];
}

export function planChange(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: ShopId | null, enabled: boolean, shopName: ShopNames): ChangePlan {
  const spec = FEATURES[key];
  let changes: FeatureChange[] = [{ key, shop_id: shopId, enabled }];
  const waitsFor: FeatureInShop[] = [];
  if (enabled) {
    for (const needed of missingRequirements(overrides, key, shopId)) {
      // What has its own confirmation is never switched on in passing: this one waits for it.
      if (FEATURES[needed.key].askedAlone) waitsFor.push(needed);
      else changes.push({ key: needed.key, shop_id: needed.shopId, enabled: true });
    }
    changes = [...changes, ...keepOneAdditions(overrides, changes)];
  }
  const next = applyChanges(overrides, changes);
  const label = (f: FeatureInShop) => featureLabel(f.key, f.shopId, shopName);
  const stops = enabled ? [] : [featureLabel(key, shopId, shopName), ...alsoStopped(overrides, changes).map(label)];
  const keeps = enabled
    ? []
    : (spec.keepsWorking ?? [])
        .map((k) => ({ key: k, shopId: FEATURES[k].perShop ? shopId : null }))
        .filter((f) => isOn(next, f.key, f.shopId))
        .map(label);
  const alsoOn = changes.slice(1).map((c) => featureLabel(c.key, c.shop_id, shopName));
  const notes: string[] = [];
  if (!enabled && key === "till" && shopId !== null && isOn(overrides, "scale_sales", shopId)) notes.push(...tillOffWithTotals(isOn(overrides, "shelf_count", shopId)));
  else if (!enabled && spec.offWarning) notes.push(spec.offWarning);
  if (enabled && spec.onWarning) notes.push(spec.onWarning);
  for (const needed of waitsFor) notes.push(`Funcionará cuando enciendas «${featureLabel(needed.key, needed.shopId, shopName)}».`);
  if (!enabled && key === "till" && !isOn(next, "till")) notes.push("Ninguna tienda podrá vender en las tablets.");
  const where = shopId === null ? "" : ` en ${shopName(shopId)}`;
  return {
    key,
    shopId,
    enabled,
    changes,
    confirm: spec.affectsTills === true || stops.length > 1 || alsoOn.length > 0,
    title: `¿${enabled ? "Encender" : "Apagar"} «${spec.name}»${where}?`,
    stops,
    keeps,
    alsoOn,
    notes,
    onTablets: spec.affectsTills ? "Las tablets lo aplican solas en unos segundos, sin recargar y nunca a mitad de un ticket." : null,
    done: `${enabled ? "Encendido" : "Apagado"}: ${featureLabel(key, shopId, shopName)}`,
  };
}

/** "Necesita la caja, apagada en la Tienda 3.": what a feature that is on waits for, one line per thing. */
export function waitingFor(overrides: readonly FeatureOverride[], key: FeatureKey, shopName: ShopNames): string[] {
  const waiting = new Map<FeatureKey, ShopId[]>();
  for (const shopId of scopesOf(key)) {
    if (!switchValue(overrides, key, shopId)) continue;
    for (const needed of missingRequirements(overrides, key, shopId)) waiting.set(needed.key, [...(waiting.get(needed.key) ?? []), ...(shopId === null ? [] : [shopId])]);
  }
  return [...waiting].map(([needed, shops]) => {
    const { name, off } = FEATURES[needed].neededAs ?? { name: `«${FEATURES[needed].name}»`, off: "sin encender" };
    return `Necesita ${name}, ${off} ${shops.length === 0 ? "ahora" : `en ${shopsObject(shops.map(shopName))}`}.`;
  });
}

/**
 * A feature of the till while no shop has one: nothing it does can happen, so the menu folds it
 * away. It stays in reach, and its stored switches stay as they are.
 */
export function cannotApply(overrides: readonly FeatureOverride[], key: FeatureKey): boolean {
  return (FEATURES[key].requires ?? []).includes("till") && !isOn(overrides, "till");
}

/** Why the switch cannot be turned off now (the last payment method of a till that is on). */
export function blockedReason(overrides: readonly FeatureOverride[], key: FeatureKey, shopId: ShopId | null): string | null {
  if (FEATURES[key].locked !== undefined || !switchValue(overrides, key, shopId)) return null;
  return changeProblem(overrides, [{ key, shop_id: shopId, enabled: false }])?.message ?? null;
}

/** What "Volver a los ajustes iniciales" would change, one line each. */
export function defaultDifferences(overrides: readonly FeatureOverride[], shopName: ShopNames): string[] {
  return FEATURE_KEYS.filter((key) => FEATURES[key].locked === undefined).flatMap((key) =>
    scopesOf(key)
      .filter((shopId) => switchValue(overrides, key, shopId) !== defaultOf(overrides, key, shopId))
      .map((shopId) => `${featureLabel(key, shopId, shopName)}: se ${defaultOf(overrides, key, shopId) ? "enciende" : "apaga"}`),
  );
}

/** What must be read before restoring the defaults switches something on (a till, say). */
export function restoreWarnings(overrides: readonly FeatureOverride[]): string[] {
  return FEATURE_KEYS.filter((key) => scopesOf(key).some((shopId) => !switchValue(overrides, key, shopId) && defaultOf(overrides, key, shopId))).flatMap(
    (key) => FEATURES[key].onWarning ?? [],
  );
}

export function describeEntry(entry: { key: string; shop_id: number | null; new_enabled: boolean | null }, shopName: ShopNames): string {
  const name = isFeatureKey(entry.key) ? FEATURES[entry.key].name : entry.key;
  const shop = isShopId(entry.shop_id) ? ` en ${shopName(entry.shop_id)}` : "";
  if (entry.new_enabled === null) return `Volvió al ajuste inicial de «${name}»${shop}`;
  return `${entry.new_enabled ? "Encendió" : "Apagó"} «${name}»${shop}`;
}

export function describeWhen(changedAt: string, today: string): string {
  const day = madridToday(new Date(changedAt)) === today ? "hoy" : formatDateMadrid(changedAt);
  return `${day} ${formatTimeMadrid(changedAt)}`;
}

export function describeWho(entry: { changed_from: string | null }, thisDevice: string | null): string {
  if (entry.changed_from === null) return "Encargado";
  return entry.changed_from === thisDevice ? "Encargado, desde este dispositivo" : `Encargado, desde otro dispositivo (${entry.changed_from})`;
}
