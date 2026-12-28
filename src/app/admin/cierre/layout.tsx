import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { featureOn } from "@/lib/features/server";

/**
 * "Cierre del día" switched off in "Funciones": its screen cannot be opened. A layout, so
 * the switch applies to the page in this folder without that page knowing about it. It is
 * not access control: the page checks the owner itself.
 */
export default async function DayCloseLayout({ children }: { children: ReactNode }) {
  await connection(); // decided per request: a 404 must never be built in
  if (!(await featureOn("day_close"))) notFound();
  return children;
}
