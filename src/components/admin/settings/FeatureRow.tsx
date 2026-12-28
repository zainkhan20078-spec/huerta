"use client";

import { Badge } from "@/components/ui/Badge";
import { Toggle } from "@/components/ui/Toggle";
import { shopsObject } from "@/lib/admin/shop-words";
import { cn } from "@/lib/cn";
import type { ShopId } from "@/lib/contracts";
import { blockedReason, type ShopNames } from "@/lib/features/menu";
import { FEATURES, type FeatureKey } from "@/lib/features/registry";
import { defaultOf, isOn, missingRequirements, scopesOf, switchValue, type FeatureOverride } from "@/lib/features/resolve";
import { TOGGLE_IN_COLUMN } from "../toggle-in-column";

/** What it does, then a column per shop; a feature that is the same everywhere has its switch in the last one. */
export const FEATURE_GRID = "md:grid md:grid-cols-[minmax(0,1fr)_repeat(3,6rem)] md:items-center md:gap-x-2 md:px-4";

/** "Siempre activo: sin PIN cualquiera podría cobrar" -> "Sin PIN cualquiera podría cobrar": its column already says that it is always on. */
function whyLocked(locked: string): string {
  const reason = locked.replace(/^Siempre activo: /, "");
  return reason.charAt(0).toUpperCase() + reason.slice(1);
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
    return { shopId, checked, blocked: blockedReason(overrides, featureKey, shopId) };
  });
  const changed = switches.some((s) => s.checked !== defaultOf(overrides, featureKey, s.shopId));
  // On, but something it needs is off: one line per thing needed, naming the shops.
  const waiting = new Map<string, ShopId[]>();
  for (const s of switches.filter((s) => s.checked && !isOn(overrides, featureKey, s.shopId))) {
    const missing = missingRequirements(overrides, featureKey, s.shopId)
      .map((d) => `«${FEATURES[d.key].name}»`)
      .join(" y ");
    waiting.set(missing, [...(waiting.get(missing) ?? []), ...(s.shopId === null ? [] : [s.shopId])]);
  }
  const notes = [
    ...(spec.locked === undefined ? [] : [whyLocked(spec.locked)]),
    ...(spec.requires ? [`Necesita: ${spec.requires.map((key) => `«${FEATURES[key].name}»`).join(", ")}.`] : []),
    ...switches.flatMap((s) => (s.blocked === null ? [] : [`${s.shopId === null ? "" : `En ${shopsObject([shopName(s.shopId)])}: `}${s.blocked}`])),
    ...[...waiting].map(([missing, shops]) =>
      shops.length === 0 || shops.length === switches.length
        ? `No funciona mientras ${missing} esté apagado.`
        : `En ${shopsObject(shops.map(shopName))} no funciona mientras ${missing} esté apagado.`,
    ),
  ];
  const everywhere = switches.length === 1;

  return (
    <article aria-labelledby={headingId} className={cn("grid items-center gap-x-3 border-t border-line px-3 py-2 first:border-t-0 md:min-h-20", everywhere ? "grid-cols-[minmax(0,1fr)_4rem]" : "grid-cols-3", FEATURE_GRID)}>
      <div className={cn("min-w-0 py-1", !everywhere && "max-md:col-span-3")}>
        <div className="flex flex-wrap items-center gap-x-2">
          <h3 id={headingId} className="leading-6 font-semibold">
            {spec.name}
          </h3>
          {changed && <Badge tone="neutral">Cambiada</Badge>}
        </div>
        <p className="text-sm text-ink-muted">
          {spec.description} {notes.join(" ")}
        </p>
      </div>
      {spec.locked !== undefined ? (
        <p className="text-right text-sm text-ink-muted md:col-span-3">Siempre activa</p>
      ) : (
        switches.map(({ shopId, checked, blocked }) => (
          <Toggle
            key={shopId ?? "all"}
            tone="primary"
            label={shopId === null ? spec.name : shopName(shopId)}
            showLabel={shopId !== null}
            checked={checked}
            disabled={disabled || blocked !== null}
            onChange={(enabled) => onToggle(featureKey, shopId, enabled)}
            className={shopId === null ? "justify-self-end px-0 md:col-start-4 md:justify-self-center" : TOGGLE_IN_COLUMN}
          />
        ))
      )}
    </article>
  );
}
