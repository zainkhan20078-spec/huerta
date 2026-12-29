"use client";

import { ChevronDown, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { changeFeatureSwitches, restoreFeatureDefaults } from "@/app/admin/ajustes/actions";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { useMutation } from "@/hooks/useMutation";
import { useTransient } from "@/hooks/useTransient";
import { loginHref } from "@/lib/auth/login-href";
import type { ShopId } from "@/lib/contracts";
import { cannotApply, defaultDifferences, matchesSearch, planChange, restoreWarnings, type ChangePlan } from "@/lib/features/menu";
import { FEATURE_GROUPS, FEATURE_KEYS, FEATURES, type FeatureKey } from "@/lib/features/registry";
import type { FeatureMenu } from "@/lib/features/server";
import type { Shop } from "@/lib/shops";
import { ScreenHead } from "../ScreenHead";
import { SCREENS_IN_ENGLISH } from "../screens-in-english";
import { SearchField } from "../SearchField";
import { ChangeConfirmModal, RestoreDefaultsModal } from "./ChangeConfirmModal";
import { FeatureRow, SwitchHeads } from "./FeatureRow";
import { RecentChanges } from "./RecentChanges";

const SIGN_IN = loginHref("/admin/ajustes");

/** The menu: search, the grouped switches, the way back to the initial ones and the recent changes. */
export function FeatureSettings({ menu, shops, thisDevice, today }: { menu: FeatureMenu; shops: readonly Shop[]; thisDevice: string | null; today: string }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<ChangePlan | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [toast, showToast, clearToast] = useTransient<string>(TOAST_MS);
  const change = useMutation(changeFeatureSwitches);
  const restore = useMutation(restoreFeatureDefaults);
  const busy = change.pending || restore.pending;
  const error = change.error ?? restore.error;
  const name = (id: ShopId) => displayShopName(shops, id);
  const differences = defaultDifferences(menu.overrides, name);
  const matching = FEATURE_KEYS.filter((key) => matchesSearch(key, query));

  const save = async (plan: ChangePlan) => {
    restore.reset();
    const outcome = await change.run({ expected_revision: menu.revision, changes: plan.changes });
    setAsking(null);
    if (outcome.ok) showToast(plan.done);
    // Someone else changed them: show what is stored now.
    else router.refresh();
  };

  const toggle = (key: FeatureKey, shopId: ShopId | null, enabled: boolean) => {
    const plan = planChange(menu.overrides, key, shopId, enabled, name);
    if (plan.confirm) setAsking(plan);
    else void save(plan);
  };

  const restoreDefaults = async () => {
    change.reset();
    const outcome = await restore.run({ expected_revision: menu.revision });
    setRestoring(false);
    if (outcome.ok) showToast("Ajustes iniciales puestos");
    else router.refresh();
  };

  return (
    <>
      <Toast text={toast} onDismiss={clearToast} placement="owner" />

      <div className="flex flex-col gap-4">
        <ScreenHead
          title="Funciones"
          lead={<p className="text-ink-muted">Apaga lo que no uses. No se borra nada: al volver a encenderlo, todo está como antes.</p>}
          english={SCREENS_IN_ENGLISH.settings}
          wideKeys={
            <Button size="lg" icon={<RotateCcw className="size-6" aria-hidden />} disabled={busy || differences.length === 0} onClick={() => setRestoring(true)}>
              Volver a los ajustes iniciales
            </Button>
          }
        />
        {error && (
          <div className="max-w-[40rem]" ref={(el) => el?.scrollIntoView({ block: "nearest" })}>
            <ErrorNotice title="No se ha guardado" error={error} signInHref={SIGN_IN} />
          </div>
        )}
        <SearchField label="Buscar función" value={query} onValueChange={setQuery} className="sm:max-w-80" />
      </div>

      {FEATURE_GROUPS.map((group) => {
        const keys = matching.filter((key) => FEATURES[key].group === group.id);
        if (keys.length === 0) return null;
        // What was searched for is shown as it is.
        const folded = query.trim() === "" ? keys.filter((key) => cannotApply(menu.overrides, key)) : [];
        const split = (list: readonly FeatureKey[]) =>
          [
            { heads: shops.map((s) => name(s.id)), keys: list.filter((key) => FEATURES[key].perShop) },
            { heads: [`Las ${shops.length} tiendas`], keys: list.filter((key) => !FEATURES[key].perShop) },
          ].filter((part) => part.keys.length > 0);
        const rows = (list: readonly FeatureKey[]) =>
          split(list).map((part) => (
            <Fragment key={part.heads.length}>
              <SwitchHeads names={part.heads} />
              {part.keys.map((key) => (
                <FeatureRow key={key} featureKey={key} overrides={menu.overrides} shopName={name} disabled={busy} onToggle={toggle} />
              ))}
            </Fragment>
          ));
        return (
          <section key={group.id} aria-labelledby={`group-${group.id}`}>
            <h2 id={`group-${group.id}`} className="mb-3 text-xl font-bold">
              {group.label}
            </h2>
            <div className="rounded-card border border-line bg-surface">
              {rows(keys.filter((key) => !folded.includes(key)))}
              {folded.length > 0 && (
                <details className="group border-t border-line first:border-t-0">
                  <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-3 md:px-4 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1">
                      <span className="block leading-6 font-semibold">{folded.map((key) => FEATURES[key].name).join(", ")}</span>
                      <span className="block text-sm text-ink-muted">Necesitan la caja, y ninguna tienda la tiene encendida.</span>
                    </span>
                    <ChevronDown className="size-6 shrink-0 text-ink-muted group-open:rotate-180" aria-hidden />
                  </summary>
                  <div className="border-t border-line">{rows(folded)}</div>
                </details>
              )}
            </div>
          </section>
        );
      })}
      {matching.length === 0 && <p className="text-ink-muted">Ninguna función con ese nombre.</p>}

      <RecentChanges changes={menu.changes} shopName={name} thisDevice={thisDevice} today={today} />

      {asking && <ChangeConfirmModal plan={asking} pending={change.pending} onCancel={() => setAsking(null)} onConfirm={() => void save(asking)} />}
      {restoring && (
        <RestoreDefaultsModal
          differences={differences}
          warnings={restoreWarnings(menu.overrides)}
          pending={restore.pending}
          onCancel={() => setRestoring(false)}
          onConfirm={() => void restoreDefaults()}
        />
      )}
    </>
  );
}
