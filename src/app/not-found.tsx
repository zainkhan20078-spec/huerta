import type { Metadata } from "next";
import { ErrorScreen } from "@/components/ui/ErrorScreen";

export const metadata: Metadata = { title: "Pantalla no encontrada" };

/**
 * Unknown URLs, notFound(), and /pos/<not a shop> (e.g. /pos/9), which src/proxy.ts rewrites
 * to Next's /_not-found route so it answers 404. Server Component: Next ships it with every route.
 */
export default function NotFound() {
  return (
    <ErrorScreen
      fullPage
      tone="info"
      title="No existe esta pantalla"
      message="La dirección no corresponde a ninguna caja ni pantalla del encargado. Vuelve al inicio y elige dónde trabajas."
      homeHref="/"
    />
  );
}
