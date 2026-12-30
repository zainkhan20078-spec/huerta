import { headers } from "next/headers";
import { after } from "next/server";
import { Suspense, type ReactNode } from "react";
import { Spinner } from "@/components/ui/Spinner";
import { openDemoShop } from "@/lib/public-demo/client";
import { DemoBanner } from "./DemoBanner";
import { SignInWait } from "./SignInWait";

/**
 * Around every page of the public demo, and only there (src/app/layout.tsx).
 *
 * A server that has just started needs a few seconds to open the shop: it begins as soon as the
 * first screen is sent, while the visitor reads it and types the PIN. Whoever is faster than
 * that sees DemoOpening.
 */
export async function DemoShell({ children }: { children: ReactNode }) {
  // Not for the redraw that answers a server action, the PIN above all: the next screen is asked for at
  // once, and this server is to be free to take it. Whatever an action needs of the shop, it opens itself.
  if (!(await headers()).has("next-action")) after(openDemoShop);
  return (
    <>
      <DemoBanner />
      <SignInWait />
      <Suspense fallback={<DemoOpening />}>{children}</Suspense>
    </>
  );
}

function DemoOpening() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <Spinner label="Abriendo la tienda de demostración…" />
      <p lang="en" className="text-ink-muted">
        Opening the demo shop…
      </p>
    </main>
  );
}
