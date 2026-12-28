import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminNav } from "@/components/admin/AdminNav";
import { LogoutButton } from "@/components/admin/LogoutButton";
import { FeaturesProvider } from "@/lib/features/client";
import { pageFeatureOverrides } from "@/lib/features/server";

export const metadata: Metadata = { title: "Encargado" };

/**
 * Owner area shell. Authorization is enforced by every page and server action
 * (requireOwnerPage / action("owner")), not here: layouts do not re-render on client
 * navigation. Below md: title and "Salir" on one row, the nav full width under them.
 * From md up: title, then the nav and "Salir" on the right of the same row.
 * The header's height sets the owner toast offset (ToastPlacement "below-header" in
 * src/components/ui/Toast.tsx): change both together.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
          <h1 className="text-2xl font-bold">Encargado</h1>
          <div className="order-last w-full md:order-none md:ml-auto md:w-auto">
            <FeaturesProvider overrides={await pageFeatureOverrides()}>
              <AdminNav />
            </FeaturesProvider>
          </div>
          <div className="ml-auto md:ml-0">
            <LogoutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-4">{children}</main>
    </div>
  );
}
