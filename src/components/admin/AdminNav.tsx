"use client";

import { ClipboardCheck, LayoutDashboard, Truck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/cn";

const LINKS = [
  { href: "/admin", label: "Resumen", Icon: LayoutDashboard },
  { href: "/admin/unloading", label: "Descarga", Icon: Truck },
  { href: "/admin/cierre", label: "Cierre", Icon: ClipboardCheck },
] as const;

function isActive(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The owner's sections as segment-styled links (not a dropdown): full width on phones, compact from sm up. */
export function AdminNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Secciones del encargado" className={cn(segmentGroupClass({ fullWidth: true }), "sm:inline-flex sm:w-auto")}>
      {LINKS.map(({ href, label, Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            // Phones: icon over label, or three sections do not fit in 390 px.
            className={cn(segmentClass({ selected: active, size: "lg", fullWidth: true }), "max-sm:flex-col max-sm:gap-0 max-sm:px-1 sm:min-w-36")}
          >
            <Icon className="size-6" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
