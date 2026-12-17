"use client";

import { LayoutDashboard, Truck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/cn";

const LINKS = [
  { href: "/admin", label: "Resumen", Icon: LayoutDashboard },
  { href: "/admin/unloading", label: "Descarga", Icon: Truck },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The owner's two sections as segment-styled links (not a dropdown): full width on phones, compact from sm up. */
export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Secciones del encargado" className={cn(segmentGroupClass({ fullWidth: true }), "sm:inline-flex sm:w-auto")}>
      {LINKS.map(({ href, label, Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link key={href} href={href} aria-current={active ? "page" : undefined} className={cn(segmentClass({ selected: active, size: "lg", fullWidth: true }), "sm:min-w-44")}>
            <Icon className="size-6" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
