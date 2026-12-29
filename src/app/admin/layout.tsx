import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { StopOffline } from "@/components/offline/StopOffline";
import { cn } from "@/lib/cn";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";

/** The template again: a plain title here would end the root layout's for every screen below. */
export const metadata: Metadata = { title: { default: "Encargado", template: "%s · Huerta" } };

/**
 * A control reached with Tab stops clear of what is fixed at the edges of the screen: the demo's
 * strip and the sticky heads above (at most 9rem), the key bar below. Without it the browser stops
 * it underneath them. Dialogs scroll by themselves and have nothing fixed over their content.
 */
const CLEAR_OF_EDGES =
  "[&_:is(a,button,input)]:scroll-mt-[calc(var(--demo-strip,0px)+9rem)] [&_:is(a,button,input)]:scroll-mb-36 [&_dialog_:is(a,button,input)]:scroll-m-0";

/**
 * Owner area shell. Authorization is enforced by every page and server action
 * (requireOwnerPage / action("owner")), not here: layouts do not re-render on client
 * navigation. One left edge for everything (16 px, 24 px from lg) and 1392 px of content at
 * most; each page sets its own h1. The room at the bottom is for the key that phones keep fixed.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const overrides = await pageFeatureOverrides();
  return (
    <div className="min-h-dvh bg-canvas print:min-h-0 print:bg-white">
      <AdminHeader overrides={overrides} />
      {!isOn(overrides, "offline_pages") && <StopOffline />}
      <main className={cn("max-w-[90rem] px-4 pt-4 pb-28 lg:px-6 lg:pt-6 lg:pb-16 print:max-w-none print:p-0", CLEAR_OF_EDGES)}>{children}</main>
    </div>
  );
}
