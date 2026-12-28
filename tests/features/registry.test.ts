import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PAYMENT_METHODS } from "@/lib/contracts";
import { FEATURE_GROUPS, FEATURE_KEYS, FEATURES, isFeatureKey, KEEP_ONE, PAYMENT_FEATURE, type FeatureKey, type KeepOneRule } from "@/lib/features/registry";

const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

/** Screens built on another branch (feat/day-close): their switches exist, their call sites merge later. */
const NOT_BUILT_YET: readonly FeatureKey[] = ["day_close", "tomorrow_buying"];

/** Everything `key` needs, directly or not. */
function needs(key: FeatureKey, seen = new Set<FeatureKey>()): Set<FeatureKey> {
  for (const dependency of FEATURES[key].requires ?? []) {
    if (seen.has(dependency)) continue;
    seen.add(dependency);
    needs(dependency, seen);
  }
  return seen;
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("feature registry", () => {
  it.each(FEATURE_KEYS)("%s is complete", (key) => {
    const spec = FEATURES[key];
    expect(key).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(spec.name.trim()).not.toBe("");
    // One plain sentence: what it does and what happens when it is off.
    expect(spec.description.endsWith(".")).toBe(true);
    expect(spec.description.slice(0, -1)).not.toMatch(/[.!?]\s/);
    expect(FEATURE_GROUPS.map((g) => g.id)).toContain(spec.group);
    for (const dependency of spec.requires ?? []) {
      expect(isFeatureKey(dependency)).toBe(true);
      // A shared feature cannot depend on a per-shop one: "which shop?" would have no answer.
      if (FEATURES[dependency].perShop) expect(spec.perShop).toBe(true);
    }
    expect(needs(key).has(key)).toBe(false);
    for (const other of spec.keepsWorking ?? []) {
      // "Keeps working" must be true: none of them may need the feature being switched off.
      expect(isFeatureKey(other)).toBe(true);
      expect(needs(other).has(key)).toBe(false);
    }
  });

  it("uses every group and no name twice", () => {
    expect(new Set(FEATURE_KEYS.map((k) => FEATURES[k].group))).toEqual(new Set(FEATURE_GROUPS.map((g) => g.id)));
    expect(new Set(FEATURE_KEYS.map((k) => FEATURES[k].name)).size).toBe(FEATURE_KEYS.length);
  });

  it("locks PIN access, the stock ledger, saving and syncing sales, and the menu itself", () => {
    const locked = FEATURE_KEYS.filter((k) => FEATURES[k].locked !== undefined);
    expect(locked.sort()).toEqual(["feature_menu", "pin_access", "sales_sync", "stock_ledger"]);
    for (const key of locked) {
      expect(FEATURES[key].locked).toMatch(/^Siempre activ/);
      expect(FEATURES[key].defaultOn).toBe(true);
      expect(FEATURES[key].keepOne).toBeUndefined();
    }
  });

  it("keeps existing behaviour by default, except the till and the scale simulator", () => {
    expect(FEATURE_KEYS.filter((k) => !FEATURES[k].defaultOn)).toEqual(["till", "scale_simulator"]);
    // The demos sell on the tablet in Shops 1 and 2; Shop 3 sells on its scales.
    expect(FEATURE_KEYS.filter((k) => FEATURES[k].demoShops)).toEqual(["till", "scale_simulator"]);
    expect(FEATURES.till.demoShops).toEqual([1, 2]);
    expect(FEATURES.scale_simulator.demoShops).toEqual([1, 2, 3]);
    // Unreadable switches must never stop a sale.
    expect(FEATURE_KEYS.filter((k) => FEATURES[k].onWhenUnknown)).toEqual(["till"]);
    expect(FEATURES.scale_simulator.onWarning).toMatch(/pesos inventados/);
    expect(FEATURES.till.onWarning).toBe("Antes de cobrar en la tablet, confirma con metrología (género al peso) y con tu gestor (tickets).");
    expect(FEATURES.till.askedAlone).toBe(true);
  });

  it("nothing but charging depends on the till", () => {
    const needingTill = FEATURE_KEYS.filter((k) => needs(k).has("till")).sort();
    expect(needingTill).toEqual(["payment_bizum", "payment_card", "payment_cash"]);
  });

  it.each(Object.keys(KEEP_ONE) as KeepOneRule[])("keep-one rule %s is per shop and has a way out", (rule) => {
    const members = FEATURE_KEYS.filter((k) => FEATURES[k].keepOne === rule);
    expect(members.length).toBeGreaterThan(1);
    expect(FEATURES[KEEP_ONE[rule].whileOn].perShop).toBe(true);
    for (const key of members) expect(FEATURES[key].perShop).toBe(true);
    // The first one is switched on with the till, so it must be a real default.
    expect(FEATURES[members[0]].defaultOn).toBe(true);
  });

  it("has a switch for every payment method", () => {
    const keys = PAYMENT_METHODS.map((m) => PAYMENT_FEATURE[m]);
    expect(new Set(keys).size).toBe(PAYMENT_METHODS.length);
    for (const key of keys) expect(FEATURES[key].keepOne).toBe("payment");
  });

  it("every switch the owner can move is read somewhere in the app", () => {
    const registry = path.join(SRC, "lib", "features", "registry.ts");
    const source = sourceFiles(SRC)
      .filter((file) => file !== registry)
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    const paymentKeys = new Set<FeatureKey>(PAYMENT_METHODS.map((m) => PAYMENT_FEATURE[m]));
    const unwired = FEATURE_KEYS.filter((key) => {
      if (FEATURES[key].locked !== undefined || NOT_BUILT_YET.includes(key)) return false;
      // The payment switches are read through PAYMENT_FEATURE.
      return paymentKeys.has(key) ? !source.includes("PAYMENT_FEATURE[") : !source.includes(`"${key}"`);
    });
    expect(unwired).toEqual([]);
  });
});
