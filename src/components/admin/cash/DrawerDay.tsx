import { ButtonLink } from "@/components/ui/ButtonLink";
import { asksOfOthers, drawerSum, eurSigned, notChecked, reasonLabel, verdict, whyNot, withoutBizum } from "@/lib/closing/cash-words";
import { historyLines } from "@/lib/closing/drawer-history";
import { typedDifference, typedLines, typedSentence } from "@/lib/closing/typed-figures";
import { whoSaid } from "@/lib/closing/tablet-words";
import type { CashDay, CashResult } from "@/lib/closing/types";
import { cn } from "@/lib/cn";
import { formatEur, toCents } from "@/lib/money";
import { formatTimeMadrid } from "@/lib/time";

import { ChangeAnswer, OtherTablet } from "./OtherTablet";

/** A drawer's evening, for the owner: the sum, every time it was counted and what was taken out or put in. */

/** One evening of cash_days(), as far as this block reads it. */
export type DrawerCash = CashResult & Pick<CashDay, "day" | "counts" | "movements"> & Partial<Pick<CashDay, "history" | "typed">>;

/** Where a month of one shop is read. */
export const cashMonthHref = (shop: number, month: string) => `/admin/cierre/dinero?tienda=${shop}&mes=${month}`;

const plain = (eur: number) => formatEur(eur).replace(/\s€$/, "");

/** "faltaban 67,40": what the person saw at that count. */
function seen(shown: Record<string, unknown> | null): string {
  const difference = shown?.difference;
  if (typeof difference !== "number") return "sin resultado";
  const cents = toCents(difference);
  if (Math.abs(cents) <= 100) return cents === 0 ? "cuadraba" : `cuadraba, ${eurSigned(cents).replace(/\s€$/, "")}`;
  return `${cents < 0 ? "faltaban" : "sobraban"} ${plain(Math.abs(difference))}`;
}

/** `monthLink`: false on the month itself. `correct`: false where the screen around it has that key already. */
export function DrawerDay({ shopId, cash, monthLink = true, correct = true }: { shopId: number; cash: DrawerCash; monthLink?: boolean; correct?: boolean }) {
  const cancelled = new Set(cash.movements.map((m) => m.cancels));
  const movements = cash.movements.filter((m) => m.cancels === null);
  const sum = cash.status === "none" ? null : drawerSum(cash);
  const history = [...historyLines(cash.history ?? [], cash.day), ...typedLines(cash)];
  const typed = typedDifference(cash);
  const line = "flex justify-between gap-4";
  return (
    <div className="flex flex-col gap-4">
      {cash.status !== "none" && asksOfOthers(cash) && <OtherTablet countId={cash.count_id} day={cash.day} cash={cash} />}
      {cash.status !== "none" && !asksOfOthers(cash) && cash.answered != null && <ChangeAnswer countId={cash.count_id} day={cash.day} answered={cash.answered} />}
      {cash.status !== "none" &&
        (cash.silent != null || cash.answered != null) &&
        whoSaid(cash, cash.day).map((said) => (
          <p key={said} className="num">
            {said}
          </p>
        ))}
      <div className="grid gap-x-10 gap-y-4 md:grid-cols-[minmax(0,18rem)_1fr]">
        <div className="num">
          {cash.status === "none" && <p className="font-semibold">Sin contar.</p>}
          {cash.status !== "none" && (
            <>
              {sum && (
                <dl>
                  {[...sum.terms, { label: sum.result.label, sign: "=" as const, value: sum.result.value }, { label: "Contado", sign: "" as const, value: plain(cash.counted) }].map((term) => (
                    <div key={term.label} className={cn(line, term.sign === "=" && "border-t border-ink font-bold")}>
                      <dt>
                        <span aria-hidden className="inline-block w-5">
                          {term.sign}
                        </span>
                        {term.label}
                      </dt>
                      <dd>{term.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {cash.difference !== null ? (
                <p className={cn("mt-1 font-bold", verdict(cash.difference).amber && "text-warn")}>{verdict(cash.difference).text.replace(/^Cuadra/, "El dinero cuadra")}</p>
              ) : (
                <>
                  <p>Contado: {formatEur(cash.counted)}</p>
                  {asksOfOthers(cash) ? null : <p className="mt-1 font-semibold">{notChecked(cash) === "falta el Bizum" ? "Falta el Bizum." : whyNot(cash, cash.takings_from !== "till").join(" ")}</p>}
                  {cash.without_bizum !== null && <p>{withoutBizum(cash.without_bizum, cash.counted)}</p>}
                </>
              )}
              {typed && <p className={cn("mt-1", !typed.waiting && "w-fit rounded-tag bg-warn-soft px-1 text-warn-ink")}>{typedSentence(typed)}</p>}
              {cash.after_count && <p className="text-ink-muted">Después de contar se cobraron {formatEur(cash.after_count.total)}. No entran en esta cuenta.</p>}
            </>
          )}
        </div>
        <div className="flex flex-col gap-3">
          {history.length > 0 && (
            <div>
              <p className="font-semibold">Lo que ha ido saliendo</p>
              <ul>
                {history.map((said) => (
                  <li key={said} className="num">
                    {said}
                  </li>
                ))}
              </ul>
              <p className="text-sm text-ink-muted">Solo lo ves tú.</p>
            </div>
          )}
          {cash.counts.length > 0 && (
            <div>
              <p className="font-semibold">{cash.counts.length === 1 ? "Contado 1 vez" : `Contado ${cash.counts.length} veces`}</p>
              <ul>
                {cash.counts.map((count) => (
                  <li key={count.count_id} className={cn("num", count.voided_at !== null && "text-ink-muted line-through")}>
                    {formatTimeMadrid(count.made_at)} contado {plain(count.counted)}, {seen(count.shown)}
                    {count.voided_at !== null && " (anulado)"}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <p className="font-semibold">Sacado y metido</p>
            {movements.length === 0 ? (
              <p className="text-ink-muted">Nada apuntado.</p>
            ) : (
              <ul>
                {movements.map((m) => (
                  <li key={m.id} className="num">
                    {formatTimeMadrid(m.occurred_at)} {reasonLabel(m.direction, m.reason)} {m.direction === "out" ? "−" : "+"}
                    {plain(m.amount)}
                    {cancelled.has(m.id) && <span className="text-ink-muted">, quitado</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        {correct && <ButtonLink href={`/pos/${shopId}?cerrar=${cash.day}&paso=dinero`}>{cash.status === "none" ? "Apuntar el recuento" : "Corregir"}</ButtonLink>}
        {monthLink && <ButtonLink href={cashMonthHref(shopId, cash.day.slice(0, 7))}>Ver el mes</ButtonLink>}
      </div>
    </div>
  );
}
