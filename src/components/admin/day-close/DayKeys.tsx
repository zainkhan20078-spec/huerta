"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Form from "next/form";
import { Button } from "@/components/ui/Button";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import { addDays, formatLongDayEs } from "@/lib/time";
import { DayDialog, type DayChoice } from "../DayDialog";
import { KeyLink } from "../KeyLink";

/** How many days the calendar key lists: a week and the same weekday before it. */
const LISTED_DAYS = 8;

/**
 * The day before, the day after (never past today) and any other, by the calendar key. The
 * chosen day is in the address; `defaultDay` is the one shown without it (yesterday before 06:00).
 */
export function DayKeys({ day, today, defaultDay }: { day: string; today: string; defaultDay: string }) {
  const href = (d: string) => (d === defaultDay ? DAY_CLOSE_PATH : `${DAY_CLOSE_PATH}?dia=${d}`);
  const previous = addDays(day, -1);
  const next = addDays(day, 1);
  const days = Array.from({ length: LISTED_DAYS }, (_, i): DayChoice => {
    const d = addDays(today, -i);
    const name = formatLongDayEs(d);
    return { day: d, href: href(d), label: i === 0 ? `Hoy, ${name}` : i === 1 ? `Ayer, ${name}` : name.charAt(0).toUpperCase() + name.slice(1) };
  });
  return (
    <>
      <KeyLink href={href(previous)} label={`Día anterior: ${formatLongDayEs(previous)}`} icon={<ChevronLeft aria-hidden />} />
      {/* Phones have room for two keys beside the title: there the calendar key leads forward too. */}
      {day < today && (
        <span className="max-sm:hidden">
          <KeyLink href={href(next)} label={`Día siguiente: ${formatLongDayEs(next)}`} icon={<ChevronRight aria-hidden />} />
        </span>
      )}
      <DayDialog key={day} title="Elegir día" days={days} shown={day}>
        <Form action={DAY_CLOSE_PATH} className="mt-4 flex items-end gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-semibold text-ink-muted">
            Otro día
            <input
              type="date"
              name="dia"
              defaultValue={day}
              max={today}
              required
              className="num min-h-16 w-full min-w-0 rounded-key border border-field bg-surface px-4 text-lg font-semibold text-ink"
            />
          </label>
          <Button type="submit" size="lg">
            Ver
          </Button>
        </Form>
      </DayDialog>
    </>
  );
}
