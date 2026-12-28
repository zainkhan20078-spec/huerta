"use client";

import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { CATEGORY_BRACKETS } from "@/lib/contracts";
import { longDay } from "@/lib/day-close/day";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import type { PurchaseRow } from "@/lib/purchase/types";

/**
 * The list to take to the market: only what has to be bought, by category, one tick box
 * per product. Prints without the screen's chrome.
 */
export function MarketList({ day, rows, backHref }: { day: string; rows: readonly PurchaseRow[]; backHref: string }) {
  const buy = rows.filter((r) => r.crates > 0).sort((a, b) => a.name.localeCompare(b.name, "es"));
  const total = buy.reduce((acc, r) => acc + r.crates, 0);
  return (
    <section aria-labelledby="market-heading" className="flex flex-col gap-3">
      <style>{"@media print { body header { display: none !important } body, .min-h-dvh { background: white !important } }"}</style>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <ButtonLink href={backHref} icon={<ArrowLeft className="size-5" aria-hidden />}>
          Volver
        </ButtonLink>
        <Button variant="primary" icon={<Printer className="size-5" aria-hidden />} onClick={() => window.print()}>
          Imprimir
        </Button>
      </div>
      <h2 id="market-heading" className="text-xl font-bold">
        Lista para el mercado · <span className="num">{longDay(day)}</span>
      </h2>
      <p className="num text-ink-muted">
        {formatCount(buy.length, { one: "producto", other: "productos" })} · {formatCount(total, CRATE_WORDS)}
      </p>
      {buy.length === 0 && <p>No hay que comprar nada según la recomendación.</p>}
      {CATEGORY_BRACKETS.map((category) => {
        const items = buy.filter((r) => r.category === category);
        if (items.length === 0) return null;
        return (
          <div key={category} className="break-inside-avoid-page">
            <h3 className="border-b border-line-strong pb-1 text-lg font-bold">{category}</h3>
            <ul className="divide-y divide-line">
              {items.map((r) => (
                <li key={r.id} className="flex break-inside-avoid items-center gap-3 py-2">
                  <span aria-hidden className="size-5 shrink-0 rounded border border-line-strong" />
                  <span className="grow">{r.name}</span>
                  <span className="num shrink-0 font-bold">{formatCount(r.crates, CRATE_WORDS)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
