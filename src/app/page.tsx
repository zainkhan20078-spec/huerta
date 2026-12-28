import { LayoutDashboard, ShoppingBasket, Truck } from "lucide-react";
import { connection } from "next/server";
import { Badge } from "@/components/ui/Badge";
import { BrandMark } from "@/components/ui/BrandMark";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * Launcher: pick a till (Caja) or the owner area. Rendered per request so a renamed shop
 * shows up at once; if the names cannot be read, the shops keep their spec labels ("Shop 1").
 */
export default async function Home() {
  await connection();
  const shops = await loadShopsOrLabels(getServiceClient(), "launcher");
  const overrides = await loadFeatureOverrides();

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-8 p-6">
      <div className="flex flex-col gap-6">
        <BrandMark />
        <h1 className="text-3xl font-bold">¿Dónde trabajas hoy?</h1>
      </div>

      <section aria-labelledby="cajas" className="flex flex-col gap-3">
        <h2 id="cajas" className="text-lg font-bold text-ink-muted">
          Tiendas
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {shops.map((shop) => (
            <ButtonLink key={shop.id} href={`/pos/${shop.id}`} size="xl" icon={<ShoppingBasket className="size-8 text-primary" aria-hidden />}>
              {shop.name}
              {!isOn(overrides, "till", shop.id) && <Badge tone="neutral">Sin caja</Badge>}
            </ButtonLink>
          ))}
        </div>
      </section>

      <section aria-labelledby="encargado" className="flex flex-col gap-3">
        <h2 id="encargado" className="text-lg font-bold text-ink-muted">
          Encargado
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ButtonLink href="/admin/unloading" size="xl" icon={<Truck className="size-7 text-primary" aria-hidden />}>
            Descarga y precios
          </ButtonLink>
          <ButtonLink href="/admin" size="xl" icon={<LayoutDashboard className="size-7 text-primary" aria-hidden />}>
            Resumen
          </ButtonLink>
        </div>
      </section>
    </main>
  );
}
