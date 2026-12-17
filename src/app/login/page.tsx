import type { Metadata } from "next";
import { sanitizeNextPath, shopIdFromPosPath } from "@/lib/auth/session-token";
import type { ShopId } from "@/lib/contracts";
import { shopName } from "@/lib/shops";
import { loadShopsOrLabels } from "@/lib/supabase/shops";
import { getServiceClient } from "@/lib/supabase/server";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "PIN" };

/** "Caja <configured shop name> — PIN" on a till's PIN screen, the owner's heading otherwise. */
async function headingFor(shopId: ShopId | null): Promise<string> {
  if (shopId === null) return "PIN del encargado";
  const shops = await loadShopsOrLabels(getServiceClient(), "login");
  return `Caja ${shopName(shops, shopId)} — PIN`;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const rawNext = typeof sp.next === "string" ? sp.next : null;
  const next = sanitizeNextPath(rawNext);
  const heading = await headingFor(next ? shopIdFromPosPath(next) : null);

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <LoginForm next={next} heading={heading} />
    </main>
  );
}
