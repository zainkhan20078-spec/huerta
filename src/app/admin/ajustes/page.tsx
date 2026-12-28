import type { Metadata } from "next";
import { ClosingDaysSettings } from "@/components/admin/settings/ClosingDaysSettings";
import { FeatureSettings } from "@/components/admin/settings/FeatureSettings";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { getTrustedDevice } from "@/lib/auth/session";
import { deviceRef } from "@/lib/features/menu";
import { loadFeatureMenu } from "@/lib/features/server";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";
import { madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Funciones" };

/** The changes listed under "Cambios recientes". */
const HISTORY_ENTRIES = 20;

/** "Funciones": switch features off and on, and the weekly closing days. A failed read throws to src/app/admin/error.tsx. */
export default async function SettingsPage() {
  await requireOwnerPage("/admin/ajustes");
  const [menu, shops, device] = await Promise.all([loadFeatureMenu(HISTORY_ENTRIES), loadShopsOrLabels(getServiceClient(), "admin/ajustes"), getTrustedDevice()]);
  return (
    <div className="flex max-w-[62rem] flex-col gap-8">
      <FeatureSettings menu={menu} shops={shops} thisDevice={device ? deviceRef(device.deviceId) : null} today={madridToday()} />
      <ClosingDaysSettings />
    </div>
  );
}
