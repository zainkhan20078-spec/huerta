import { Card } from "@/components/ui/Card";
import { Notice } from "@/components/ui/Notice";
import { weekdayList } from "@/lib/closing-days";
import { longDay } from "@/lib/day-close/day";
import { formatCount } from "@/lib/money";
import { relativeDay, shortDay } from "@/lib/purchase/reasons";
import { REPORT_TIME, type PurchaseView } from "@/lib/purchase/types";
import { addDays, daysBetween } from "@/lib/time";

/**
 * What the figures cover and what they do not: the state of the data (still selling, days
 * ahead), the closures around the chosen day and the next fiestas.
 */
export function Coverage({ view }: { view: PurchaseView }) {
  const daysAhead = daysBetween(view.today, view.day);
  // Days between today and the chosen day: no sales yet, but the average counts them.
  const missing = Math.max(0, daysAhead - 1);
  // Weekly days off are listed once, not date by date.
  const closures = view.calendar.filter((c) => c.closed && !c.weekly && c.date >= view.today);
  const closedNext = view.calendar.some((c) => c.closed && !c.weekly && c.date === addDays(view.day, 1));
  const weekly = view.closingDays.filter((s) => (s.weekdays?.length ?? 0) > 0);

  return (
    <div className="flex flex-col gap-3">
      {view.closed === null && view.missingSales.length > 0 && (
        <Notice tone="warn" title="Faltan ventas en la media">
          <span className="num">
            {view.missingSales.map((m) => `${m.shop}: sin datos de ventas ${m.days} de ${m.of} días`).join(" · ")}. La media cuenta esos días como si no se
            hubiera vendido nada: las cifras salen bajas.
          </span>
        </Notice>
      )}
      {view.closed === null && (
        <>
          {daysAhead === 0 && (
            <Notice tone="info">Es el cálculo del mensaje de las 04:30, hecho con las ventas y el stock de ahora.</Notice>
          )}
          {daysAhead >= 1 && view.stillSelling && (
            <Notice tone="warn" title="Hoy todavía se está vendiendo">
              La media y el stock cambiarán hasta el cierre. La cifra definitiva, a partir de las {REPORT_TIME}.
            </Notice>
          )}
          {missing > 0 && (
            <Notice tone="warn" title="Faltan días por vender antes de ese día">
              <span className="num">
                {formatCount(missing, { one: "día", other: "días" })} sin ventas todavía {missing === 1 ? "cuenta" : "cuentan"} como días sin vender, y el
                stock es el de hoy: las cifras salen bajas. Vuelve a mirarlo la víspera.
              </span>
            </Notice>
          )}
        </>
      )}
      <Card className="flex flex-col gap-2 p-4">
        <h3 className="text-lg font-bold">Qué cubre</h3>
        <p>
          La compra es para <strong className="font-semibold">las ventas de un solo día</strong> (el {longDay(view.day)}). No suma lo que se venderá los
          días siguientes, tampoco antes de un cierre: si no vas a poder comprar, añade tú las cajas de esos días.
          {closedNext && " El mensaje de las 04:30 dice «compra para N días más», pero sus cajas tampoco los incluyen."}
        </p>
        <p className="text-sm text-ink-muted">
          No cuenta la merma que habrá ni los pedidos ya hechos que aún no estén descargados y publicados. Es una recomendación: Huerta no hace ningún
          pedido.
        </p>
        {view.closedThatDay.length > 0 && (
          <p className="font-semibold">
            {view.closedThatDay.join(", ")}: no abre ese día, ni sus ventas ni su stock cuentan.
          </p>
        )}
        {weekly.length > 0 && (
          <p>
            <span className="font-semibold">Cierre semanal: </span>
            {weekly.map((s) => `${s.name} ${weekdayList(s.weekdays ?? [])}`).join(" · ")}
          </p>
        )}
        {closures.length > 0 && (
          <p className="num">
            <span className="font-semibold">Cierres: </span>
            {closures.map((c) => `${shortDay(c.date)} (${c.names.join(", ")})`).join(" · ")}
          </p>
        )}
        {view.calendar.some((c) => !c.closed && c.date >= view.day) && (
          <p className="num">
            <span className="font-semibold">Fiestas cerca: </span>
            {view.calendar
              .filter((c) => !c.closed && c.date >= view.day)
              .map((c) => `${c.names.join(", ")} ${relativeDay(c.date, view.today)}`)
              .join(" · ")}
          </p>
        )}
        {view.nextOpenDay !== null && (
          <p className="num">
            <span className="font-semibold">Después, se abre el </span>
            {longDay(view.nextOpenDay)}.
          </p>
        )}
      </Card>
    </div>
  );
}
