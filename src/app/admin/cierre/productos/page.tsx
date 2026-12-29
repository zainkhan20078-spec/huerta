import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { ScaleProductsScreen } from "@/components/admin/day-close/ScaleProductsScreen";
import { ScreenHead } from "@/components/admin/ScreenHead";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Notice } from "@/components/ui/Notice";
import { loadProductsDay } from "@/lib/admin/scale-products-data";
import { requireOwnerPage } from "@/lib/auth/page-auth";
import { ShopIdSchema } from "@/lib/contracts";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { TOTAL_DAYS_BACK } from "@/lib/day-close/evening";
import { isOn } from "@/lib/features/resolve";
import { pageFeatureOverrides } from "@/lib/features/server";
import { getServiceClient } from "@/lib/supabase/server";
import { loadShops } from "@/lib/supabase/shops";
import { addDays, formatLongDayEs, madridToday } from "@/lib/time";

export const metadata: Metadata = { title: "Productos de la balanza" };

/** ?tienda=3&dia=2026-12-28: the lines the shop's own scale printed for that day. The owner's alone. */
export default async function ScaleProductsPage({ searchParams }: { searchParams: Promise<{ tienda?: string | string[]; dia?: string | string[] }> }) {
  const { tienda, dia } = await searchParams;
  const shop = ShopIdSchema.safeParse(Number(tienda));
  const day = typeof dia === "string" && /^20\d\d-\d\d-\d\d$/.test(dia) && !Number.isNaN(Date.parse(dia)) ? dia : null;
  await requireOwnerPage(shop.success && day ? `${DAY_CLOSE_PATH}/productos?tienda=${shop.data}&dia=${day}` : DAY_CLOSE_PATH);
  const today = madridToday(new Date());
  if (!shop.success || day === null || day > today) notFound();

  const db = getServiceClient();
  const overrides = await pageFeatureOverrides();
  const name = (await loadShops(db)).find((s) => s.id === shop.data)?.name ?? "";
  const back = `${DAY_CLOSE_PATH}?dia=${day}&tienda=${shop.data}`;
  const why = !isOn(overrides, "scale_sales", shop.data)
    ? "«Ventas de la balanza» está apagada en esta tienda. Enciéndela en Funciones para añadir productos. Lo que ya está guardado se queda."
    : day < addDays(today, -TOTAL_DAYS_BACK)
      ? `Solo se pueden añadir productos a los últimos ${TOTAL_DAYS_BACK} días.`
      : null;
  const loaded = why === null ? await loadProductsDay(db, shop.data, day, overrides) : null;

  return (
    <>
      <ScreenHead
        title="Productos de la balanza"
        lead={
          <p className="num text-lg">
            {name}, {formatLongDayEs(day)}
          </p>
        }
        english="The lines the shop's own scale printed for this day, typed by the manager."
        keys={
          <ButtonLink href={back} icon={<ArrowLeft className="size-7" aria-hidden />} aria-label="Volver al cierre">
            Cierre
          </ButtonLink>
        }
      />
      {loaded?.state === "ready" ? (
        <ScaleProductsScreen
          key={loaded.booked.id}
          shopId={shop.data}
          day={day}
          back={back}
          booked={loaded.booked}
          source={loaded.source}
          codes={loaded.codes}
          products={loaded.products}
          saved={loaded.saved}
          removed={loaded.removed}
        />
      ) : (
        <div className="mt-4 flex max-w-[40rem] flex-col items-start gap-4">
          <Notice tone="info">
            {why ??
              (loaded?.state === "two_days"
                ? "A este día no se le pueden añadir productos: el papel lleva dos días."
                : "Primero falta el total de ese día. Los productos se añaden después.")}
          </Notice>
          {loaded?.state === "no_total" && <ButtonLink href={`/pos/${shop.data}?cerrar=${day}&paso=ventas`}>Apuntar el total</ButtonLink>}
        </div>
      )}
    </>
  );
}
