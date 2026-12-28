import { Boxes, LayoutDashboard, RefreshCw, Scale, Truck, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import type { CSSProperties } from "react";
import { demoStatus } from "@/components/demo/demo-status";
import { displayShopName } from "@/components/pos/shop-display-name";
import { BrandMark } from "@/components/ui/BrandMark";
import { cn } from "@/lib/cn";
import type { FeatureKey } from "@/lib/features/registry";
import { isOn } from "@/lib/features/resolve";
import { loadFeatureOverrides } from "@/lib/features/server";
import { crateLabel } from "@/lib/public-demo/entrance";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";
import { madridToday } from "@/lib/time";
import { CRATE, CRATE_CARD, CRATE_CARD_NAME, CRATE_EDGE, CRATE_PICTURE, CRATE_PLAIN, CRATE_PLAIN_CARD, DESK_KEY, ENTRANCE_PAGE, MAST, PRESS } from "./entrance-styles";

const DESK: ReadonlyArray<{ href: string; title: string; caption: string; en: string; enMore?: string; Icon: LucideIcon; feature?: FeatureKey }> = [
  { href: "/admin/cierre", title: "Cierre del día", caption: "Qué se vendió y qué queda", en: "Close the day", Icon: Scale, feature: "day_close" },
  { href: "/admin/compra", title: "Compra para mañana", caption: "Cuántas cajas pedir", en: "Buy for tomorrow", Icon: Boxes, feature: "tomorrow_buying" },
  { href: "/admin", title: "Resumen", caption: "Ventas de hoy y traspasos", en: "Dashboard", Icon: LayoutDashboard },
  { href: "/admin/unloading", title: "Descarga y precios", caption: "Facturas, cajas y precios", en: "Deliveries", enMore: " and prices", Icon: Truck },
];

/**
 * Launcher: the three shops as crates (their seasonal pictures in the public demo only, white
 * keys in a real shop) and the manager's keys below. A shop whose till is switched off says
 * "Vende en la balanza"; a manager's screen switched off has no key. One left edge; from 640 px
 * the crates take the height that is left, so the page ends with the screen. Rendered per
 * request so a renamed shop shows up at once.
 */
export default async function Home() {
  await connection();
  const [status, shops, overrides] = await Promise.all([demoStatus(), loadShopsOrLabels(getServiceClient(), "launcher"), loadFeatureOverrides()]);
  const demo = status !== "real";
  const asleep = status === "asleep";
  const day = madridToday();

  return (
    <main
      className={cn(
        ENTRANCE_PAGE,
        "pb-5 lg:pb-7",
        demo && !asleep && "sm:h-[calc(100dvh-var(--demo-strip,0px))] sm:min-h-160 sm:grid-rows-[auto_auto_minmax(220px,46vw)_auto_auto] lg:min-h-150 lg:grid-rows-[auto_auto_minmax(240px,min(40vw,720px))_auto_auto]",
        asleep && "sm:h-[calc(100dvh-var(--demo-strip,0px))] sm:min-h-190 sm:grid-rows-[auto_auto_auto_minmax(220px,46vw)_auto_auto] lg:min-h-180 lg:grid-rows-[auto_auto_auto_minmax(240px,min(40vw,720px))_auto_auto]",
      )}
    >
      <header className={MAST}>
        <BrandMark className="lg:h-11.5" />
        {demo && (
          <div className="max-w-[62ch] text-sm text-pretty text-ink-muted lg:col-start-3">
            <p>
              <b className="font-semibold text-ink">Caja, stock y compra de tres fruterías en Zaragoza.</b>
            </p>
            <p lang="en">
              <b className="font-semibold text-ink">In English:</b> a till, stock and buying app for three fruit shops. Sell something, close the day, then buy for tomorrow.
            </p>
          </div>
        )}
      </header>

      {asleep && (
        <section role="status" className="mt-4 grid max-w-[40rem] gap-3 rounded-card border border-line bg-surface p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6">
          <div>
            <p className="font-bold">La demo está arrancando</p>
            <p className="text-ink-muted">Espera un minuto y vuelve a cargar.</p>
            <p lang="en" className="text-ink-muted">
              The demo is starting. Wait a minute, then reload.
            </p>
          </div>
          {/* A full load, not a client navigation: the page must ask the database again. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" className={cn(DESK_KEY, PRESS, "min-h-16 justify-self-start px-5 text-lg font-semibold sm:justify-self-auto")}>
            <RefreshCw className="size-6 shrink-0" aria-hidden />
            Recargar
          </a>
        </section>
      )}

      <h1 className="mt-4 text-2xl font-bold lg:mt-5 lg:text-3xl">¿Dónde trabajas hoy?</h1>

      <nav
        aria-label="Tiendas"
        className={cn(
          "mt-2.5 grid gap-2.5 sm:grid-cols-3 sm:gap-4 lg:mt-4",
          demo ? "auto-rows-[clamp(92px,12.4dvh,136px)] sm:auto-rows-[minmax(0,1fr)]" : "auto-rows-[88px] sm:auto-rows-[112px] lg:auto-rows-[136px]",
        )}
      >
        {shops.map((shop, i) => {
          const label = demo ? crateLabel(i, day) : null;
          const name = displayShopName(shops, shop.id);
          return (
            <Link
              key={shop.id}
              href={`/pos/${shop.id}`}
              className={cn(CRATE, PRESS, label ? CRATE_EDGE : CRATE_PLAIN)}
              style={label ? ({ "--ground": label.ground, "--y": label.y } as CSSProperties) : undefined}
            >
              {label && <Image src={label.src} alt="" width={1200} height={900} unoptimized loading="eager" fetchPriority="high" className={CRATE_PICTURE} />}
              <span className={label ? cn(CRATE_CARD, "bottom-3 sm:max-lg:flex-col sm:max-lg:items-start lg:bottom-4") : cn(CRATE_PLAIN_CARD, "sm:max-lg:flex-col sm:max-lg:items-start sm:max-lg:justify-center")}>
                <b className={cn("cartel", CRATE_CARD_NAME, label ? "sm:text-4xl" : "lg:text-4xl")}>{name}</b>
                {!isOn(overrides, "till", shop.id) && (
                  <small className="shrink-0 text-sm font-semibold text-ink-muted">
                    Vende en la balanza
                    {demo && (
                      <span lang="en" className="font-normal">
                        , sells at the scale
                      </span>
                    )}
                  </small>
                )}
              </span>
            </Link>
          );
        })}
      </nav>

      <h2 id="encargado" className="mt-5 text-xl font-bold lg:mt-7">
        Encargado
      </h2>
      <nav aria-labelledby="encargado" className="mt-2 grid grid-cols-2 gap-2.5 lg:mt-3 lg:grid-cols-4 lg:gap-4">
        {DESK.filter((key) => !key.feature || isOn(overrides, key.feature)).map(({ href, title, caption, en, enMore, Icon }) => (
          <Link key={href} href={href} className={cn(DESK_KEY, PRESS, "min-h-20 lg:min-h-22 lg:gap-4 lg:px-5")}>
            <Icon className="size-7 shrink-0" aria-hidden />
            <span>
              <b className="block text-base leading-5 font-semibold text-balance lg:text-lg">{title}</b>
              {demo ? (
                <small lang="en" className="block text-sm text-ink-muted">
                  {en}
                  {enMore && <span className="max-sm:hidden">{enMore}</span>}
                </small>
              ) : (
                <small className="hidden text-sm text-ink-muted lg:block">{caption}</small>
              )}
            </span>
          </Link>
        ))}
      </nav>
    </main>
  );
}
