"use client";

import Link, { useLinkStatus } from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/Button";

function IconOrWait({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();
  if (!pending) return children;
  return <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />;
}

/** A square key that leads to another day of the same screen; it waits in the key that was pressed. */
export function KeyLink({ href, label, icon }: { href: string; label: string; icon: ReactNode }) {
  return (
    // The same route with another day shows no loading screen: the key itself says it is working.
    <Link href={href} aria-label={label} prefetch={false} className={buttonClass({ variant: "secondary", size: "icon" })}>
      <IconOrWait>{icon}</IconOrWait>
    </Link>
  );
}
