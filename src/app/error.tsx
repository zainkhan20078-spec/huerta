"use client";

import { ErrorScreen } from "@/components/ui/ErrorScreen";

/** Unexpected render errors outside the till and the owner area (launcher, login). Details stay in the server logs. */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorScreen
      fullPage
      title="No se ha podido mostrar esta pantalla"
      message="Las ventas cobradas siguen guardadas. Vuelve a intentarlo o vuelve al inicio."
      error={error}
      retry={retry}
      homeHref="/"
    />
  );
}
