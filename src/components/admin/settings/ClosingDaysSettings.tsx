import { Card } from "@/components/ui/Card";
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
    <Card id="cierre-semanal" className="flex scroll-mt-4 flex-col gap-3 p-4">
      <h3 className="text-lg font-bold">Días de cierre semanal</h3>
      <p>
        La media de 7 días cuenta solo los días que abre cada tienda, y un día de descanso no se lee como un día sin ventas. Los festivos ya salen del
        calendario. Si abren todos los días, guarda sin marcar nada.
      </p>
      <ClosingDaysEditor shops={shops} />
    </Card>
  );
}
