"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { changeFeatureSwitches, restoreFeatureDefaults } from "@/app/admin/ajustes/actions";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { useMutation } from "@/hooks/useMutation";
import { useTransient } from "@/hooks/useTransient";
import { loginHref } from "@/lib/auth/login-href";
import { cn } from "@/lib/cn";
import type { ShopId } from "@/lib/contracts";
import { defaultDifferences, matchesSearch, planChange, restoreWarnings, type ChangePlan } from "@/lib/features/menu";
import { FEATURE_GROUPS, FEATURE_KEYS, FEATURES, type FeatureKey } from "@/lib/features/registry";
import type { FeatureMenu } from "@/lib/features/server";
import type { Shop } from "@/lib/shops";
import { ScreenHead } from "../ScreenHead";
import { SearchField } from "../SearchField";
import { ChangeConfirmModal, RestoreDefaultsModal } from "./ChangeConfirmModal";
import { FEATURE_GRID, FeatureRow } from "./FeatureRow";
import { RecentChanges } from "./RecentChanges";

const SIGN_IN = loginHref("/admin/ajustes");

/** The menu: search, the grouped switches, "Restaurar valores por defecto" and the recent changes. */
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
    if (outcome.ok) showToast("Valores por defecto restaurados");
    else router.refresh();
  };

  return (
    <>
      <Toast text={toast} onDismiss={clearToast} placement="owner" />

      <div className="flex flex-col gap-4">
        <ScreenHead
          title="Funciones"
          lead={<p className="text-ink-muted">Apaga lo que no uses. No se borra nada: al volver a encenderlo, todo está como antes.</p>}
          wideKeys={
            <Button size="lg" icon={<RotateCcw className="size-6" aria-hidden />} disabled={busy || differences.length === 0} onClick={() => setRestoring(true)}>
              Restaurar valores por defecto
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
        return (
          <section key={group.id} aria-labelledby={`group-${group.id}`}>
            <h2 id={`group-${group.id}`} className="mb-3 text-xl font-bold">
              {group.label}
            </h2>
            <div className="rounded-card border border-line bg-surface">
              {keys.some((key) => FEATURES[key].perShop) && (
                // From md up the shops' names stand once, over their switches.
                <div aria-hidden className={cn("h-9 border-b border-line text-center text-sm font-semibold text-ink-muted max-md:hidden", FEATURE_GRID)}>
                  <span />
                  {shops.map((s) => (
                    <span key={s.id} className="truncate">
                      {name(s.id)}
                    </span>
                  ))}
                </div>
              )}
              <div>
                {keys.map((key) => (
                  <FeatureRow key={key} featureKey={key} overrides={menu.overrides} shopName={name} disabled={busy} onToggle={toggle} />
                ))}
              </div>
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
