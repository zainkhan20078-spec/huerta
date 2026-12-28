import { House } from "lucide-react";
import type { Metadata } from "next";
import { InEnglish } from "@/components/demo/InEnglish";
import { BrandMark } from "@/components/ui/BrandMark";
import { ButtonLink } from "@/components/ui/ButtonLink";

export const metadata: Metadata = { title: "Pantalla no encontrada" };

/**
 * Unknown URLs, notFound(), and /pos/<not a shop> (e.g. /pos/9), which src/proxy.ts rewrites
 * to Next's /_not-found route so it answers 404. Server Component: Next ships it with every route.
 */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh max-w-[40rem] flex-col items-start px-4 pt-6 pb-10 lg:px-6 lg:pt-8">
      <BrandMark height={34} />
      <h1 className="mt-10 text-2xl font-bold lg:text-3xl">No existe esta pantalla</h1>
      <p className="mt-1 text-ink-muted">La dirección no corresponde a ninguna caja ni pantalla del encargado. Vuelve al inicio y elige dónde trabajas.</p>
      <InEnglish className="mt-1">This page does not exist. Go back to the start and choose a door.</InEnglish>
      <ButtonLink href="/" variant="primary" size="lg" icon={<House className="size-6" aria-hidden />} className="mt-6">
        Volver al inicio
      </ButtonLink>
    </main>
  );
}
