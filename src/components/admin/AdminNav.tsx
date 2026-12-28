"use client";

import { Boxes, LayoutDashboard, Scale, Settings, Truck, type LucideIcon } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { buttonClass } from "@/components/ui/Button";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/cn";
import { useFeatures } from "@/lib/features/client";

interface Section {
  href: string;
  label: string;
  Icon: LucideIcon;
  /** Hides a screen that is switched off in "Funciones"; absent = always shown. */
  visible?: (on: ReturnType<typeof useFeatures>) => boolean;
}

/** In the order of the owner's day. Each screen that can be switched off follows its own switch. */
const SECTIONS: readonly Section[] = [
  { href: "/admin", label: "Resumen", Icon: LayoutDashboard },
  { href: "/admin/unloading", label: "Descarga", Icon: Truck },
  { href: "/admin/cierre", label: "Cierre", Icon: Scale, visible: (on) => on("day_close") },
  { href: "/admin/compra", label: "Compra", Icon: Boxes, visible: (on) => on("tomorrow_buying") },
];

const SETTINGS_PATH = "/admin/ajustes";

function isActive(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

/** Under the word that was pressed, until its screen is here. Most have a frame ready and show it at once; the dashboard does not (its page says why). */
function OnItsWay() {
  const { pending } = useLinkStatus();
  return pending && <span aria-hidden className="absolute bottom-1 left-1/2 -ml-1.75 size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />;
}

/**
 * The owner's sections as one joined chooser of links, and "Funciones" as the settings key.
 * `contents`: both are laid out by the header (AdminHeader), so on phones the key stays beside
 * "Salir" and the sections, words only, take a row of their own.
 */
export function AdminNav() {
  const pathname = usePathname();
  const on = useFeatures();
  const settings = isActive(pathname, SETTINGS_PATH);
  return (
    <nav aria-label="Secciones del encargado" className="contents">
      <div className={cn(segmentGroupClass({}), "order-last w-full lg:order-none lg:ml-auto lg:w-auto")}>
        {SECTIONS.filter((section) => section.visible?.(on) ?? true).map(({ href, label, Icon }) => {
          const active = isActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={cn(segmentClass({ selected: active, size: "lg", fullWidth: true }), "relative max-lg:px-1 max-lg:text-base lg:min-w-34 lg:flex-none lg:px-5")}
            >
              <Icon className="size-6 max-lg:hidden" aria-hidden />
              {label}
              <OnItsWay />
            </Link>
          );
        })}
      </div>
      <Link
        href={SETTINGS_PATH}
        aria-current={settings ? "page" : undefined}
        className={cn(settings ? "flex size-16 shrink-0 items-center justify-center rounded-key bg-ink text-white [&>svg]:size-7" : buttonClass({ variant: "secondary", size: "icon" }), "max-lg:ml-auto")}
      >
        <Settings aria-hidden />
        <span className="sr-only">Funciones</span>
      </Link>
    </nav>
  );
}
