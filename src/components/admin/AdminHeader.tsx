import Link from "next/link";
import { BrandMark } from "@/components/ui/BrandMark";
import { FeaturesProvider } from "@/lib/features/client";
import type { FeatureOverride } from "@/lib/features/resolve";
import { AdminNav } from "./AdminNav";
import { LogoutButton } from "./LogoutButton";

/**
 * The owner's header, on the same left and right edges as every page under it. Below lg the
 * wordmark, "Funciones" and "Salir" share a row and the sections take the next one.
 * `data-admin-header`: the market list on a phone puts its own header in this one's place.
 */
export function AdminHeader({ overrides }: { overrides: readonly FeatureOverride[] }) {
  return (
    <header data-admin-header className="border-b border-line bg-surface print:hidden">
      <div className="flex max-w-[90rem] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 lg:px-6">
        <Link href="/" className="flex min-h-16 items-center rounded-tag">
          <BrandMark height={34} />
          <span className="sr-only">, ir al inicio</span>
        </Link>
        <FeaturesProvider overrides={overrides}>
          <AdminNav />
        </FeaturesProvider>
        <LogoutButton />
      </div>
    </header>
  );
}
