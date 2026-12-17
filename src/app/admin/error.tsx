"use client";

import { ErrorScreen } from "@/components/ui/ErrorScreen";

/** Unexpected render errors in the owner area, shown inside the admin shell. Details stay in the server logs. */
export default function AdminError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen title="Algo ha fallado" message="No se ha podido mostrar esta pantalla. Inténtalo de nuevo." error={error} retry={retry} />;
}
