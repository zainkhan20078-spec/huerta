"use client";

import { ErrorScreen } from "@/components/ui/ErrorScreen";

/**
 * A crash anywhere in the till. Queued sales live in IndexedDB, outside React, so the
 * screen says so and offers one big way back.
 */
export default function PosError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ErrorScreen
      fullPage
      title="No se ha podido mostrar la caja"
      message="Las ventas cobradas siguen guardadas en este dispositivo. Toca «Recargar» para volver a la caja."
      error={error}
      retry={retry}
      retryLabel="Recargar"
    />
  );
}
