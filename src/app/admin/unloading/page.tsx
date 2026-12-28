import type { Metadata } from "next";
import { UnloadingWorkspace } from "@/components/admin/unloading/UnloadingWorkspace";
import { loadDraftWorkspace } from "@/lib/admin/queries";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { FeaturesProvider } from "@/lib/features/client";
import { pageFeatureOverrides } from "@/lib/features/server";

export const metadata: Metadata = { title: "Descarga y precios" };

/** §S3: scan facturas & crates, assign shops, review prices, publish to the 3 POS. A failed read throws to src/app/admin/error.tsx. */
export default async function UnloadingPage() {
  await requireOwnerPage("/admin/unloading");
  const [{ drafts, openPublished, shops }, overrides] = await Promise.all([loadDraftWorkspace(), pageFeatureOverrides()]);
  return (
    <FeaturesProvider overrides={overrides}>
      <UnloadingWorkspace drafts={drafts} openPublished={openPublished} shops={shops} />
    </FeaturesProvider>
  );
}
