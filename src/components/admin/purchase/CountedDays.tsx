import { closureReason } from "@/lib/calendar-names";
import { cn } from "@/lib/cn";
import type { CountedDay } from "@/lib/purchase/types";
import { keepTogether } from "@/lib/admin/figures";
import { shortShops } from "@/lib/admin/shop-words";
import { daysBetween, formatLongDayEs, weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

/** The word on the day that is bought for: a word, not a ring or a colour. */
function dayWord(date: string, today: string): string {
  const days = daysBetween(today, date);
  return days === 0 ? "Hoy" : days === 1 ? "Mañana" : "Compra";
}

/**
 * The day bought for and the ones whose fiestas count for it, one bordered row; as wide as their
 * words where there is no room for equal columns. `bought`: the day it is for. `caption`: what of
 * all this is already in the order (countedCaption).
 */
export function CountedDays({ days, bought, today, caption, className }: { days: readonly CountedDay[]; bought: string; today: string; caption?: string; className?: string }) {
  const row = (
    <ol
      aria-label="Los próximos días"
      style={{ "--days": `repeat(${days.length}, minmax(0, 1fr))` } as React.CSSProperties}
      className={cn("grid overflow-hidden rounded-card border border-line bg-surface max-[68.74rem]:grid-flow-col min-[68.75rem]:grid-cols-(--days)", caption === undefined && className)}
    >
      {days.map((d) => (
        <li key={d.date} aria-label={formatLongDayEs(d.date)} // The height of a fiesta with two effects, so the strip is as tall for any day.
          className={cn("flex min-h-26 flex-col gap-1 border-line px-1.5 pt-2 pb-2.5 not-first:border-l max-[24rem]:px-1 sm:px-2 min-[68.75rem]:min-w-0", d.closed !== null && "bg-canvas")}>
          <p className="flex items-baseline gap-1.5 max-[24rem]:gap-1">
            <span className="text-sm text-ink-muted">{WEEKDAY_NAMES_ES[weekdayOf(d.date)].slice(0, 3)}</span>
            <span className="num cartel text-2xl leading-7">{Number(d.date.slice(8, 10))}</span>
          </p>
          <div className="num flex flex-col text-sm leading-4.5 text-ink-muted">
            {d.date === bought && <span className="text-base leading-5.5 font-bold text-ink max-[24rem]:text-sm">{dayWord(d.date, today)}</span>}
            {d.closed !== null && (
              <>
                <span className="font-bold text-ink">Cerrado</span>
                <span>{closureReason(d.closed)}</span>
              </>
            )}
            {d.events.map((e) => (
              <span key={e.name} className="flex flex-col">
                <span className="font-bold text-ink">{e.name}</span>
                {e.effects.map((effect) => (
                  <span key={effect}>{effect}</span>
                ))}
              </span>
            ))}
            {d.weekdayEffect !== null && <span>{d.weekdayEffect}</span>}
            {d.closedShops.length > 0 && <span>Cierra {shortShops(d.closedShops)}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
  if (caption === undefined) return row;
  return (
    <div className={className}>
      <p className="num mb-1.5 text-sm text-ink-muted">{keepTogether(caption)}</p>
      {row}
    </div>
  );
}
