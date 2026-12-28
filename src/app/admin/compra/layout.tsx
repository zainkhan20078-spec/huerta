import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { featureOn } from "@/lib/features/server";

/**
 * "Compra para mañana" switched off in "Funciones": its screen cannot be opened. A layout, so
 * the switch applies to the page in this folder without that page knowing about it. It is
 * not access control: the page checks the owner itself.
 */
export default async function TomorrowBuyingLayout({ children }: { children: ReactNode }) {
  await connection(); // decided per request: a 404 must never be built in
  if (!(await featureOn("tomorrow_buying"))) notFound();
  return children;
}
