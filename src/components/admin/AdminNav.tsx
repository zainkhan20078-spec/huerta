"use client";

import { LayoutDashboard, ToggleRight, Truck, type LucideIcon } from "lucide-react";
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
  { href: "/admin/ajustes", label: "Funciones", Icon: ToggleRight },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

/** The owner's sections as segment-styled links (not a dropdown): full width below md (icons above the labels on phones). */
export function AdminNav() {
  const pathname = usePathname();
  const on = useFeatures();
  return (
    <nav aria-label="Secciones del encargado" className={cn(segmentGroupClass({ fullWidth: true }), "md:inline-flex md:w-auto")}>
      {LINKS.filter((link) => link.visible?.(on) ?? true).map(({ href, label, Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(segmentClass({ selected: active, size: "lg", fullWidth: true }), "max-sm:flex-col max-sm:gap-0.5 max-sm:px-1 max-sm:text-base lg:min-w-40")}
          >
            <Icon className="size-6" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
