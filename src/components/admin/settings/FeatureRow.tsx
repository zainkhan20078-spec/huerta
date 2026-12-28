"use client";

import { Lock } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Toggle } from "@/components/ui/Toggle";
import type { ShopId } from "@/lib/contracts";
import { blockedReason, type ShopNames } from "@/lib/features/menu";
import { FEATURES, type FeatureKey } from "@/lib/features/registry";
import { defaultOf, isOn, missingRequirements, scopesOf, switchValue, type FeatureOverride } from "@/lib/features/resolve";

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
  const locked = spec.locked !== undefined;
  const headingId = `feature-${featureKey}`;
  const switches = scopesOf(featureKey).map((shopId) => {
    const checked = switchValue(overrides, featureKey, shopId);
    return { shopId, checked, blocked: blockedReason(overrides, featureKey, shopId) };
  });
  const changed = switches.some((s) => s.checked !== defaultOf(overrides, featureKey, s.shopId));
  const where = (shopId: ShopId | null) => (shopId === null ? "" : `En ${shopName(shopId)}: `);
  // On, but something it needs is off: one line per thing needed, naming the shops.
  const waiting = new Map<string, ShopId[]>();
  for (const s of switches.filter((s) => s.checked && !isOn(overrides, featureKey, s.shopId))) {
    const missing = missingRequirements(overrides, featureKey, s.shopId)
      .map((d) => `«${FEATURES[d.key].name}»`)
      .join(" y ");
    waiting.set(missing, [...(waiting.get(missing) ?? []), ...(s.shopId === null ? [] : [s.shopId])]);
  }
  const inert = [...waiting].map(([missing, shops]) =>
    shops.length === 0 ? `No funciona mientras ${missing} esté apagado.` : `En ${shops.map(shopName).join(", ")}: no funciona mientras ${missing} esté apagado.`,
  );

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-2 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h4 id={headingId} className="text-lg font-bold">
          {spec.name}
        </h4>
        {locked && (
          <Badge tone="neutral" icon={<Lock aria-hidden />}>
            Siempre activa
          </Badge>
        )}
        {changed && <Badge tone="warn">Cambiada</Badge>}
      </div>
      <p className="text-ink-muted">{spec.description}</p>
      {locked && <p className="text-sm text-ink-muted">{spec.locked}</p>}
      {spec.requires && <p className="text-sm text-ink-muted">Necesita: {spec.requires.map((key) => `«${FEATURES[key].name}»`).join(", ")}.</p>}
      <div role="group" aria-labelledby={headingId} className="flex flex-wrap gap-x-4">
        {switches.map(({ shopId, checked, blocked }) => (
          <Toggle
            key={shopId ?? "all"}
            tone="primary"
            label={shopId === null ? (checked ? "Encendida" : "Apagada") : shopName(shopId)}
            checked={checked}
            disabled={locked || disabled || blocked !== null}
            onChange={(enabled) => onToggle(featureKey, shopId, enabled)}
          />
        ))}
      </div>
      {switches
        .filter((s) => s.blocked !== null)
        .map((s) => (
          <p key={s.shopId ?? "all"} className="text-sm text-warn-ink">
            {where(s.shopId)}
            {s.blocked}
          </p>
        ))}
      {inert.map((text) => (
        <p key={text} className="text-sm text-warn-ink">
          {text}
        </p>
      ))}
    </article>
  );
}
