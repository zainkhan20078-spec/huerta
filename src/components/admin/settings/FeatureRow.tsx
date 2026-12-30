"use client";

import { Badge } from "@/components/ui/Badge";
import { Toggle } from "@/components/ui/Toggle";
import { shopsObject } from "@/lib/admin/shop-words";
import { cn } from "@/lib/cn";
import type { ShopId } from "@/lib/contracts";
import { blockedReason, waitingFor, type ShopNames } from "@/lib/features/menu";
import { FEATURES, type FeatureKey } from "@/lib/features/registry";
import { defaultOf, missingRequirements, scopesOf, switchValue, type FeatureOverride } from "@/lib/features/resolve";
import { TOGGLE_IN_COLUMN } from "../toggle-in-column";

/** What it does, then a column per shop; a feature that is the same everywhere has its switch across the three. */
const GRID = "md:grid md:grid-cols-[minmax(0,1fr)_repeat(3,6rem)] md:items-center md:gap-x-2 md:px-4";

/** From md up, what the switches under it are for: each shop, or all of them at once. A screen reader hears it from each switch. */
export function SwitchHeads({ names }: { names: readonly string[] }) {
  return (
    <div aria-hidden className={cn("h-9 border-line text-center text-sm font-semibold text-ink-muted not-first:border-t max-md:hidden", GRID)}>
      <span />
      {names.map((name) => (
        <span key={name} className={cn("truncate", names.length === 1 && "md:col-span-3")}>
          {name}
        </span>
      ))}
    </div>
  );
}

/** One feature: what it does, its switch (or one per shop) and why anything is held. */
export function FeatureRow({
  featureKey,
  overrides,
  shopName,
  disabled,
  onToggle,
}: {
  featureKey: FeatureKey;
  overrides: readonly FeatureOverride[];
  shopName: ShopNames;
  disabled: boolean;
  onToggle: (key: FeatureKey, shopId: ShopId | null, enabled: boolean) => void;
}) {
  const spec = FEATURES[featureKey];
  const headingId = `feature-${featureKey}`;
  const switches = scopesOf(featureKey).map((shopId) => {
    const checked = switchValue(overrides, featureKey, shopId);
    const idle = checked && missingRequirements(overrides, featureKey, shopId).length > 0;
    return { shopId, checked, idle, blocked: blockedReason(overrides, featureKey, shopId) };
  });
  const changed = switches.some((s) => s.checked !== defaultOf(overrides, featureKey, s.shopId));
  const notes = [
    ...(spec.locked === undefined ? [] : [spec.locked]),
    ...switches.flatMap((s) => (s.blocked === null ? [] : [`${s.shopId === null ? "" : `En ${shopsObject([shopName(s.shopId)])}: `}${s.blocked}`])),
    ...waitingFor(overrides, featureKey, shopName),
  ];
  const everywhere = switches.length === 1;

  return (
    <article aria-labelledby={headingId} className={cn("grid items-center gap-x-3 border-t border-line px-3 py-2 first:border-t-0 md:min-h-20", everywhere ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-3", GRID)}>
      <div className={cn("min-w-0 py-1", !everywhere && "max-md:col-span-3")}>
        <div className="flex flex-wrap items-center gap-x-2">
          <h3 id={headingId} className="leading-6 font-semibold">
            {spec.name}
          </h3>
          {changed && <Badge tone="neutral">Con cambios</Badge>}
        </div>
        <p className="text-sm text-ink-muted">
          {spec.description} {notes.join(" ")}
        </p>
      </div>
      {spec.locked !== undefined ? (
        <p className="text-right text-sm text-ink-muted max-md:max-w-20 md:col-span-3 md:text-center">No se puede apagar</p>
      ) : (
        switches.map(({ shopId, checked, idle, blocked }) => (
          <Toggle
            key={shopId ?? "all"}
            tone="primary"
            label={shopId === null ? spec.name : shopName(shopId)}
            showLabel={shopId !== null}
            checked={checked}
            idle={idle}
            disabled={disabled || blocked !== null}
            onChange={(enabled) => onToggle(featureKey, shopId, enabled)}
            className={shopId === null ? "max-md:px-0 md:col-span-3 md:justify-self-center md:px-0" : TOGGLE_IN_COLUMN}
          />
        ))
      )}
    </article>
  );
}
