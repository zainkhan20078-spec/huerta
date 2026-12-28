import type { Metadata } from "next";
import Image from "next/image";
import type { CSSProperties } from "react";
import { demoStatus } from "@/components/demo/demo-status";
import { displayShopName } from "@/components/pos/shop-display-name";
import { BrandMark } from "@/components/ui/BrandMark";
import { sanitizeNextPath, shopIdFromPosPath } from "@/lib/auth/session-token";
import { cn } from "@/lib/cn";
import type { ShopId } from "@/lib/contracts";
import { DEMO_PINS } from "@/lib/public-demo/config";
import { crateLabel } from "@/lib/public-demo/entrance";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";
import { madridToday } from "@/lib/time";
import { CRATE, CRATE_CARD, CRATE_CARD_NAME, CRATE_EDGE_LG, CRATE_PICTURE, ENTRANCE_PAGE, MAST } from "../entrance-styles";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "PIN" };

/** The till being opened: "Caja de <shop>", or the owner's area (which reads no names). */
async function door(shopId: ShopId | null): Promise<{ detail: string; shop: { name: string; position: number } | null }> {
  if (shopId === null) return { detail: "Acceso del encargado", shop: null };
  const shops = await loadShopsOrLabels(getServiceClient(), "login");
  const name = displayShopName(shops, shopId);
  return { detail: `Caja de ${name}`, shop: { name, position: shops.findIndex((s) => s.id === shopId) } };
}

/**
 * The PIN screen. In the public demo a till also shows its shop's crate, as on the launcher,
 * and a key that enters with the published PIN; while the demo's database is waking up the
 * crate stays and no PIN is offered. The wordmark stays where the launcher has it.
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const rawNext = typeof sp.next === "string" ? sp.next : null;
  const next = sanitizeNextPath(rawNext);
  const shopId = next ? shopIdFromPosPath(next) : null;
  const [status, { detail, shop }] = await Promise.all([demoStatus(), door(shopId)]);

  const crate = shop && status !== "real" ? crateLabel(Math.max(0, shop.position), madridToday()) : null;
  // Both keys, or no PIN ever reaches the page. Never a PIN from the environment.
  const demoPin = status === "demo" ? (shopId === null ? DEMO_PINS.ownerPin : DEMO_PINS.staffPin) : null;

  return (
    <main className={cn(ENTRANCE_PAGE, "grid-rows-[auto_1fr] gap-y-3 pb-3 lg:pb-7")}>
      <header className={MAST}>
        <BrandMark className="lg:h-11.5" />
      </header>
      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)] content-start gap-y-3.5 min-[30rem]:max-lg:grid-cols-[22.375rem] min-[30rem]:max-lg:justify-center lg:content-center lg:justify-center lg:pb-[clamp(0px,4dvh,2.5rem)]",
          crate ? "lg:grid-cols-[minmax(0,28.3125rem)_20rem] lg:gap-x-14" : "lg:grid-cols-[20rem]",
        )}
      >
        {crate && shop && (
          <div
            className={cn(CRATE, "h-[clamp(3.75rem,calc(100dvh-37rem),7rem)] lg:h-auto lg:min-h-105", CRATE_EDGE_LG)}
            style={{ "--ground": crate.ground, "--y": crate.y } as CSSProperties}
          >
            <Image src={crate.src} alt="" width={1200} height={900} unoptimized loading="eager" fetchPriority="high" className={CRATE_PICTURE} />
            <span aria-hidden className={cn(CRATE_CARD, "bottom-[calc(50%-1.5rem)] lg:bottom-4")}>
              <b className={cn("cartel", CRATE_CARD_NAME, "sm:text-4xl")}>{shop.name}</b>
            </span>
          </div>
        )}
        <LoginForm next={next} heading="Introduce el PIN" detail={detail} detailHidden={crate !== null} demoPin={demoPin} />
      </div>
    </main>
  );
}
