import type { Metadata } from "next";
import { UnloadingWorkspace } from "@/components/admin/unloading/UnloadingWorkspace";
import { loadDraftWorkspace } from "@/lib/admin/queries";
import { loadScalePrices } from "@/lib/admin/scale-prices";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { FeaturesProvider } from "@/lib/features/client";
import { featureOn, pageFeatureOverrides } from "@/lib/features/server";

export const metadata: Metadata = { title: "Descarga y precios" };

/** §S3: scan facturas & crates, assign shops, review prices, publish to the 3 POS. A failed read throws to src/app/admin/error.tsx. */
export default async function UnloadingPage() {
  await requireOwnerPage("/admin/unloading");
  const [purchaseCheck, overrides] = await Promise.all([featureOn("purchase_check"), pageFeatureOverrides()]);
  const now = new Date();
  const [workspace, statuses] = await Promise.all([loadDraftWorkspace(now, { purchaseCheck }), loadScalePrices(overrides)]);
  return (
    <FeaturesProvider overrides={overrides}>
      <UnloadingWorkspace {...workspace} scalePrices={{ statuses, now: now.toISOString() }} />
    </FeaturesProvider>
  );
}
