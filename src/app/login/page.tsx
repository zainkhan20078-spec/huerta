import type { Metadata } from "next";
import { sanitizeNextPath, shopIdFromPosPath } from "@/lib/auth/session-token";
import type { ShopId } from "@/lib/contracts";
import { DemoPins } from "@/components/demo/DemoPins";
import { DEMO_PINS } from "@/lib/public-demo/config";
import { isPublicDemoForDisplay } from "@/lib/public-demo/state";
import { shopName } from "@/lib/shops";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "PIN" };

/** Under "Introduce el PIN": "Caja de <configured shop name>" on a till, the owner's area otherwise. */
async function detailFor(shopId: ShopId | null): Promise<string> {
  if (shopId === null) return "Acceso del encargado";
  const shops = await loadShopsOrLabels(getServiceClient(), "login");
  return `Caja de ${shopName(shops, shopId)}`;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const rawNext = typeof sp.next === "string" ? sp.next : null;
  const next = sanitizeNextPath(rawNext);
  const detail = await detailFor(next ? shopIdFromPosPath(next) : null);

  // Both keys, or no PIN ever reaches the page. Never a PIN from the environment.
  const pins = (await isPublicDemoForDisplay()) ? DEMO_PINS : null;

  return (
    <main className={pins ? "flex min-h-dvh flex-col items-center justify-center gap-4 p-6" : "flex min-h-dvh items-center justify-center p-6"}>
      {pins && <DemoPins ownerPin={pins.ownerPin} staffPin={pins.staffPin} />}
      <LoginForm next={next} heading="Introduce el PIN" detail={detail} />
    </main>
  );
}
