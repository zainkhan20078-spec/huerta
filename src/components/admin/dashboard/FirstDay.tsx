import { PackagePlus, Truck } from "lucide-react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { formatCount } from "@/lib/money";

/**
 * Nothing recorded at all: instead of rows of "s/d", what to do first. `scanning`: "Escanear
 * facturas" is switched on.
 */
export function FirstDay({ draftCount, scanning }: { draftCount: number; scanning: boolean }) {
  const drafts = draftCount > 0;
  const sentence = drafts
    ? `Hay ${formatCount(draftCount, { one: "producto", other: "productos" })} por publicar. Al publicarlos ${draftCount === 1 ? "entra" : "entran"} en las tiendas.`
    : scanning
      ? "Todavía no hay nada apuntado. Empieza por la factura de hoy: de ella salen los productos, las cajas y los precios."
      : "Empieza por lo que ha llegado hoy.";
  const Icon = drafts || scanning ? Truck : PackagePlus;
  return (
    <div className="mt-4 flex max-w-[40rem] flex-col items-start gap-4">
      <p className="num text-ink-muted">{sentence}</p>
      <ButtonLink href="/admin/unloading" variant="primary" size="lg" icon={<Icon className="size-6" aria-hidden />} className="max-sm:w-full">
        {drafts ? "Publicar los precios" : scanning ? "Escanear la factura de hoy" : "Añadir mercancía a mano"}
      </ButtonLink>
    </div>
  );
}
