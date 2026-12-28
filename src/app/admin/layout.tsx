import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { pageFeatureOverrides } from "@/lib/features/server";

export const metadata: Metadata = { title: "Encargado" };

/**
 * Owner area shell. Authorization is enforced by every page and server action
 * (requireOwnerPage / action("owner")), not here: layouts do not re-render on client
 * navigation. One left edge for everything (16 px, 24 px from lg) and 1392 px of content at
 * most; each page sets its own h1. The room at the bottom is for the key that phones keep fixed.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas print:min-h-0 print:bg-white">
      <AdminHeader overrides={await pageFeatureOverrides()} />
      <main className="max-w-[90rem] px-4 pt-4 pb-28 lg:px-6 lg:pt-6 lg:pb-16 print:max-w-none print:p-0">{children}</main>
    </div>
  );
}
