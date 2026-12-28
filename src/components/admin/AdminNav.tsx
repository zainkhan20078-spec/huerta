"use client";

import { ClipboardCheck, LayoutDashboard, ShoppingCart, ToggleRight, Truck, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/cn";
import { useFeatures } from "@/lib/features/client";

interface NavLink {
  href: string;
  label: string;
  Icon: LucideIcon;
  /** Hides a screen that is switched off in "Funciones"; absent = always shown. */
  visible?: (on: ReturnType<typeof useFeatures>) => boolean;
}

const LINKS: readonly NavLink[] = [
  { href: "/admin", label: "Resumen", Icon: LayoutDashboard },
  { href: "/admin/unloading", label: "Descarga", Icon: Truck },
  { href: "/admin/cierre", label: "Cierre", Icon: ClipboardCheck, visible: (on) => on("day_close") },
  // Opened from "Cierre"; with that screen off it needs its own way in.
  { href: "/admin/compra", label: "Compra", Icon: ShoppingCart, visible: (on) => on("tomorrow_buying") && !on("day_close") },
  { href: "/admin/ajustes", label: "Funciones", Icon: ToggleRight },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The owner's sections as segment-styled links (not a dropdown): full width below lg (icons above the labels on phones). */
export function AdminNav() {
  const pathname = usePathname();
  const on = useFeatures();
  return (
    <nav aria-label="Secciones del encargado" className={cn(segmentGroupClass({ fullWidth: true }), "lg:inline-flex lg:w-auto")}>
      {LINKS.filter((link) => link.visible?.(on) ?? true).map(({ href, label, Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            // Phones: icon over label, or four sections do not fit in 390 px.
            className={cn(segmentClass({ selected: active, size: "lg", fullWidth: true }), "max-sm:flex-col max-sm:gap-0 max-sm:px-1 max-sm:text-base lg:min-w-36")}
          >
            <Icon className="size-6" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
