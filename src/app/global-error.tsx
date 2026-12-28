"use client";

import { ErrorScreen } from "@/components/ui/ErrorScreen";
import "./globals.css";

/**
 * Errors in the root layout itself. This replaces the whole document, so it brings its
 * own <html>, <body>, styles and title (metadata exports are not supported here).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="es" className="h-full">
      <body className="min-h-full bg-canvas text-ink antialiased">
        <title>Error · Huerta</title>
        <ErrorScreen
          fullPage
          title="No se ha podido cargar la aplicación"
          message="Lo guardado en este dispositivo no se pierde. Vuelve a intentarlo."
          error={error}
          retry={retry}
          homeHref="/"
        />
      </body>
    </html>
  );
}
