import { ChevronLeft, ChevronRight } from "lucide-react";
import Form from "next/form";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { addDays } from "@/lib/time";

export const DAY_CLOSE_PATH = "/admin/cierre";

/**
 * Previous / next day, a date field and "Hoy". A GET form: the chosen day is in the URL.
 * `defaultDay` is the one shown without it (yesterday before 06:00).
 */
export function DayPicker({ day, today, defaultDay }: { day: string; today: string; defaultDay: string }) {
  const previous = addDays(day, -1);
  const next = addDays(day, 1);
  const href = (d: string) => (d === defaultDay ? DAY_CLOSE_PATH : `${DAY_CLOSE_PATH}?dia=${d}`);
  return (
    <nav aria-label="Elegir día" className="flex flex-wrap items-center gap-2">
      <ButtonLink href={href(previous)} aria-label="Día anterior" icon={<ChevronLeft className="size-6" aria-hidden />} />
      <Form action={DAY_CLOSE_PATH} className="flex grow basis-56 items-center gap-2 sm:grow-0">
        <label className="flex min-h-16 min-w-0 grow items-center gap-3 rounded-key border border-field bg-surface px-4 focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary">
          <span className="text-sm font-semibold text-ink-muted">Día</span>
          <input key={day} type="date" name="dia" defaultValue={day} max={today} required className="num w-full min-w-0 bg-transparent text-lg font-semibold outline-none" />
        </label>
        <Button type="submit">Ver</Button>
      </Form>
      {day >= today ? (
        <Button aria-label="Día siguiente" disabled icon={<ChevronRight className="size-6" aria-hidden />} />
      ) : (
        <ButtonLink href={href(next)} aria-label="Día siguiente" icon={<ChevronRight className="size-6" aria-hidden />} />
      )}
      {day !== today && <ButtonLink href={href(today)}>Hoy</ButtonLink>}
    </nav>
  );
}
