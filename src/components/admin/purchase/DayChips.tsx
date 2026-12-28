"use client";

import Link from "next/link";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { purchaseDays } from "@/lib/purchase/day";
import { shortDay } from "@/lib/purchase/reasons";
import type { CalendarDay } from "@/lib/purchase/types";

export const PURCHASE_PATH = "/admin/compra";

/** The days that can be bought for, with their closures and fiestas, as links. */
export function DayChips({ day, today, calendar }: { day: string; today: string; calendar: readonly CalendarDay[] }) {
  return (
    <nav aria-label="Día para el que se compra" className="max-w-full overflow-x-auto">
      <div className={segmentGroupClass({})}>
        {purchaseDays(today).map((d, i) => {
          const event = calendar.find((c) => c.date === d);
          const selected = d === day;
          return (
            <Link
              key={d}
              href={i === 1 ? PURCHASE_PATH : `${PURCHASE_PATH}?dia=${d}`}
              aria-current={selected ? "page" : undefined}
              className={segmentClass({ selected })}
            >
              <span className="flex flex-col items-center whitespace-nowrap">
                <span className="num">{i === 0 ? "Hoy" : i === 1 ? "Mañana" : shortDay(d)}</span>
                {event && <span className="text-sm">{event.closed ? "Cerrado" : event.names[0]}</span>}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
