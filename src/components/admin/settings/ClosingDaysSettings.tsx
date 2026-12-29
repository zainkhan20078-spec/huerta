import { loadClosingDays } from "@/lib/closing-days-data";
import { getServiceClient } from "@/lib/supabase/server";
import { ClosingDaysEditor } from "./ClosingDaysEditor";

/**
 * Weekly closing days, self-contained (it loads what it shows). In "Funciones", which can never be
 * switched off, because the day close, the buying advice and the 04:30 message all use them.
 * Owner screens only: the caller has checked the session.
 */
export async function ClosingDaysSettings() {
  const shops = await loadClosingDays(getServiceClient());
  return (
    <section id="cierre-semanal" aria-labelledby="closing-days-heading" className="scroll-mt-[calc(var(--demo-strip,0px)+1rem)]">
      <h2 id="closing-days-heading" className="text-xl font-bold">
        Días de cierre semanal
      </h2>
      <p className="mb-4 max-w-[40rem] text-ink-muted">
        Marca los días que no abre cada tienda, para que un día de descanso no cuente como un día sin ventas. Los festivos ya salen del calendario. Si abren todos los días, guarda sin marcar nada.
        {/* What is said for the first time counts from today. */}
        {shops.some((s) => s.weekdays !== null) && " Un cambio cuenta desde mañana."}
      </p>
      <ClosingDaysEditor shops={shops} />
    </section>
  );
}
