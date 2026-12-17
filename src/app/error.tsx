"use client";

import { ErrorScreen } from "@/components/ui/ErrorScreen";

/** Unexpected render errors outside the till and the owner area (launcher, login). Details stay in the server logs. */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorScreen
      fullPage
      title="Algo ha fallado"
      message="No se ha podido mostrar esta pantalla. Inténtalo de nuevo."
      error={error}
      retry={retry}
      homeHref="/"
    />
  );
}
