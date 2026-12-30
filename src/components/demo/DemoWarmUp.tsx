"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Public demo: while a visitor reads the first screen or the PIN screen, has the server of the API
 * routes open its shop (app/api/demo/warm), so that the till's first sale does not wait for it.
 * No cookie goes with it, and whatever becomes of it, nobody is told.
 */
export function DemoWarmUp() {
  const pathname = usePathname();
  const reading = pathname === "/" || pathname === "/login";
  useEffect(() => {
    if (reading) void fetch("/api/demo/warm", { method: "POST", credentials: "omit" }).catch(() => undefined);
  }, [reading]);
  return null;
}
