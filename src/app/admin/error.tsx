"use client";

import { usePathname } from "next/navigation";
import { ErrorScreen } from "@/components/ui/ErrorScreen";

interface FailedScreen {
  path: string;
  /** The h1 the screen would have. */
  title: string;
  failed: string;
  safe: string;
}

/** The first whose path starts the address; "/admin" last. */
const SCREENS: readonly FailedScreen[] = [
  { path: "/admin/unloading", title: "Descarga y precios", failed: "No se ha podido cargar la descarga", safe: "Los precios que hayas cambiado siguen guardados en este dispositivo." },
  { path: "/admin/cierre", title: "Cierre del día", failed: "No se ha podido cargar el cierre", safe: "Los datos están guardados." },
  {
    path: "/admin/compra",
    title: "Compra para mañana",
    failed: "No se ha podido calcular la compra",
    safe: "Las ventas están guardadas. Si tienes activado el aviso de las 04:30, lleva los cambios principales.",
  },
  { path: "/admin/ajustes", title: "Funciones", failed: "No se han podido cargar las funciones", safe: "Siguen como estaban." },
  { path: "/admin", title: "Resumen", failed: "No se ha podido cargar el resumen", safe: "Lo vendido en las cajas se guarda en cada tablet y se envía cuando vuelva la conexión." },
];

/** Unexpected errors in the owner area, inside its shell and under the screen's own title. Details stay in the server logs. */
export default function AdminError({ error, retry }: { error: unknown; retry: () => void }) {
  const pathname = usePathname();
  const screen = SCREENS.find((s) => pathname.startsWith(s.path)) ?? SCREENS[SCREENS.length - 1];
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold lg:text-3xl">{screen.title}</h1>
      <ErrorScreen title={screen.failed} message={screen.safe} error={error} retry={retry} />
    </div>
  );
}
