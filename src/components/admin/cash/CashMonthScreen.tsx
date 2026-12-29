import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { KeyLink } from "@/components/admin/KeyLink";
import { ScreenHead } from "@/components/admin/ScreenHead";
import { SlateSum } from "@/components/admin/sum/SlateSum";
import { buttonClass } from "@/components/ui/Button";
import type { CashMonth, MonthRow } from "@/lib/admin/cash-month";
import type { Sum, SumSign } from "@/lib/admin/sum";
import { eurSigned } from "@/lib/closing/cash-words";
import type { CashDay } from "@/lib/closing/types";
import { cn } from "@/lib/cn";
import { formatEur, formatInt } from "@/lib/money";
import { WEEKDAY_NAMES_ES, weekdayOf } from "@/lib/time";
import { cashMonthHref, DrawerDay } from "./DrawerDay";

export interface CashMonthScreenProps {
  /** "2026-12" */
  month: string;
  /** The month it is now. */
  thisMonth: string;
  shop: { id: number; name: string };
  /** Those that count their money. */
  shops: readonly { id: number; name: string }[];
  figures: CashMonth;
  days: readonly CashDay[];
}

const monthName = (month: string) => new Intl.DateTimeFormat("es-ES", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const shifted = (month: string, by: number) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)).toISOString().slice(0, 7);

/** A figure under a head that says euros. */
const figure = (cents: number | null) => (cents === null ? "s/d" : formatEur(cents / 100).replace(/\s€$/, ""));
const days = (n: number) => (n === 1 ? "1 día" : `${formatInt(n)} días`);
const term = (label: string, sign: SumSign, cents: number) => ({ label, sign, value: figure(Math.abs(cents)) });
const result = (label: string, cents: number) => ({ label, value: eurSigned(cents).replace(/\s€$/, ""), unit: "€" });

function sumsOf({ sums }: CashMonth): Sum[] {
  return [
    {
      terms: [
        term(`Sobró en ${days(sums.over.days)}`, "", sums.over.cents),
        term(`Faltó en ${days(sums.short.days)}`, "−", sums.short.cents),
        term(`En los ${formatInt(sums.fit.days)} que cuadran`, sums.fit.cents < 0 ? "−" : "+", sums.fit.cents),
      ],
      result: result("Diferencia", sums.difference),
    },
    {
      terms: [term("Sacado al cerrar", "", sums.takenAtClose), term("Durante el día", "+", sums.duringDay)],
      result: result("Para el encargado", sums.forOwner),
    },
  ];
}

/** Día and Diferencia and Se saca on a phone; all six from a tablet on. */
const COLUMNS = "grid grid-cols-[5rem_1fr_6rem] items-center gap-x-3 md:grid-cols-[6rem_1fr_1.6fr_1fr_1fr_1fr]";
const WIDE = "text-right max-md:hidden";

function Row({ row }: { row: MonthRow }) {
  return (
    <span className={cn(COLUMNS, "num min-h-16 px-3")}>
      <span>
        {WEEKDAY_NAMES_ES[weekdayOf(row.day)].slice(0, 3)} {Number(row.day.slice(8))}
      </span>
      <span className={WIDE}>{figure(row.takings)}</span>
      <span className={cn("text-right", row.words.amber && "font-semibold text-warn")}>{row.words.text}</span>
      <span className={WIDE}>{figure(row.counted)}</span>
      <span className={WIDE}>{figure(row.left)}</span>
      <span className="text-right">{figure(row.taken)}</span>
    </span>
  );
}

export function CashMonthScreen({ month, thisMonth, shop, shops, figures, days: read }: CashMonthScreenProps) {
  const name = monthName(month);
  const title = `Dinero de la ${shop.name}, ${name}${month.slice(0, 4) === thisMonth.slice(0, 4) ? "" : ` de ${month.slice(0, 4)}`}`;
  const [before, after] = [shifted(month, -1), shifted(month, 1)];
  const byDay = new Map(read.map((d) => [d.day, d]));
  const counted = figures.rows.some((r) => r.state !== "uncounted");
  return (
    <div className="flex flex-col gap-6">
      <ScreenHead
        title={title}
        lead={counted ? <p className="num text-lg">{figures.head.join(" ")}</p> : undefined}
        english="One shop's cash, day by day: what was missing or over, and what was taken out."
        keys={
          <>
            <KeyLink href={cashMonthHref(shop.id, before)} label={`Mes anterior: ${monthName(before)}`} icon={<ChevronLeft className="size-7" aria-hidden />} />
            {month < thisMonth && <KeyLink href={cashMonthHref(shop.id, after)} label={`Mes siguiente: ${monthName(after)}`} icon={<ChevronRight className="size-7" aria-hidden />} />}
          </>
        }
        wideKeys={
          shops.length < 2 ? undefined : (
            <nav aria-label="Tienda" className="flex flex-wrap gap-2">
              {shops.map((s) => (
                <Link key={s.id} href={cashMonthHref(s.id, month)} aria-current={s.id === shop.id ? "page" : undefined} className={cn(buttonClass({ variant: "secondary", size: "lg" }), s.id === shop.id && "border-ink bg-ink text-white hover:bg-ink")}>
                  {s.name}
                </Link>
              ))}
            </nav>
          )
        }
      />
      {!counted ? (
        <p className="text-lg">Todavía no se ha contado el dinero en {name}.</p>
      ) : (
        <>
          <SlateSum label={`El dinero de ${name}`} sums={sumsOf(figures)} />
          <div className="rounded-card border border-line bg-surface">
            <div aria-hidden className={cn(COLUMNS, "border-b border-line px-3 py-2 text-sm font-semibold")}>
              <span>Día</span>
              <span className={WIDE}>Cobrado, €</span>
              <span className="text-right">Diferencia, €</span>
              <span className={WIDE}>Contado, €</span>
              <span className={WIDE}>Se deja, €</span>
              <span className="text-right">Se saca, €</span>
            </div>
            <ul className="divide-y divide-line">
              {figures.rows.map((row) => {
                const day = byDay.get(row.day);
                return (
                  <li key={row.day}>
                    <details>
                      <summary className="cursor-pointer list-none active:bg-canvas [&::-webkit-details-marker]:hidden">
                        <Row row={row} />
                      </summary>
                      {day && (
                        <div className="border-t border-line bg-canvas px-3 py-4">
                          <DrawerDay shopId={shop.id} cash={day} monthLink={false} />
                        </div>
                      )}
                    </details>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
