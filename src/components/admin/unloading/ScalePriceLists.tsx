"use client";

import { Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { sameLists, viewOf } from "@/lib/closing/prices";
import {
  COPY_FAILED,
  COPY_KEY,
  copiedList,
  copiedToast,
  offerNote,
  OWNER_INTRO,
  OWNER_TITLE,
  ownerLine,
  SCALE_LISTS_ID,
  speaksToday,
  tableFoot,
  UNREAD,
} from "@/lib/closing/price-words";
import type { ChangedPrice, ScalePriceStatus } from "@/lib/closing/types";
import { cn } from "@/lib/cn";
import { formatInt, formatPriceNumber } from "@/lib/money";
import { byShelfCode } from "@/lib/names";
import type { Shop } from "@/lib/shops";

const figure = (value: number | null) => (value === null ? "–" : formatPriceNumber(value));

function Rows({ row, withCode }: { row: ChangedPrice; withCode: boolean }) {
  const view = viewOf(row);
  const { offer } = view;
  const cell = "border-t border-line py-1";
  const oldOffer = row.old_offer_units !== null && row.old_offer_price !== null ? Math.floor(Math.round(row.old_offer_price * 100) / row.old_offer_units) / 100 : null;
  return (
    <>
      <tr className="h-10">
        {withCode && <td className={cn(cell, "pl-4 max-sm:pl-3")}>{row.code ?? "–"}</td>}
        <th scope="row" className={cn(cell, "px-3 text-left font-semibold wrap-break-word max-sm:px-2", !withCode && "pl-4 max-sm:pl-3")}>
          {row.name}
          {view.unit === "ud" && <span className="font-normal text-ink-muted">, la unidad</span>}
        </th>
        <td className={cn(cell, "px-3 text-right text-ink-muted max-sm:px-2")}>{figure(view.before)}</td>
        <td className={cn(cell, "pr-4 pl-3 text-right font-bold max-sm:pr-3 max-sm:pl-2")}>{figure(view.price)}</td>
      </tr>
      {offer?.kind === "set" && (
        <tr className="h-10">
          {withCode && <td />}
          <td className={cn("px-3 py-1 max-sm:px-2", !withCode && "pl-4 max-sm:pl-3")}>desde {formatInt(offer.offer.units)} unidades, cada una</td>
          <td className="px-3 py-1 text-right text-ink-muted max-sm:px-2">{figure(oldOffer)}</td>
          <td className="py-1 pr-4 pl-3 text-right font-bold max-sm:pr-3 max-sm:pl-2">{figure(offer.offer.perCents / 100)}</td>
        </tr>
      )}
      {(offer?.kind === "ended" || offer?.kind === "impossible") && (
        <tr>
          {withCode && <td />}
          <td colSpan={3} className={cn("px-3 pb-2 font-semibold max-sm:px-2", !withCode && "pl-4 max-sm:pl-3")}>
            {offerNote(offer)}
          </td>
        </tr>
      )}
    </>
  );
}

/**
 * On "Descarga y precios": what each shop that sells on its own scale still has to key in, to copy into a
 * message. `statuses` null: it could not be read. `now`: the server's time, so that "hoy" is the same twice.
 */
export function ScalePriceLists({ statuses, shops, now, onCopied }: { statuses: ScalePriceStatus | null; shops: readonly Shop[]; now: string; onCopied: (line: string) => void }) {
  /** The list that could not be copied: it is shown as text, to be held with a finger. */
  const [failed, setFailed] = useState<string | null>(null);
  const at = new Date(now);
  const speaking = (statuses ?? []).filter((s) => speaksToday(s, at));
  if (statuses !== null && speaking.length === 0) return null;
  const nameOf = (id: number) => shops.find((s) => s.id === id)?.name ?? `Tienda ${id}`;

  const copy = async (text: string, prices: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setFailed(null);
      onCopied(copiedToast(prices));
    } catch {
      setFailed(text);
    }
  };

  return (
    <section id={SCALE_LISTS_ID} aria-labelledby="scale-lists-heading" className="flex max-w-[62rem] scroll-mt-4 flex-col gap-4">
      <div>
        <h2 id="scale-lists-heading" className="text-xl font-bold">
          {OWNER_TITLE}
        </h2>
        <p className="text-ink-muted">{statuses === null ? UNREAD : OWNER_INTRO}</p>
      </div>
      {sameLists(speaking).map((group) => {
        const [status] = group;
        const line = ownerLine(
          group.map((s) => nameOf(s.shop_id)),
          status,
          at,
        );
        const withCode = status.prices.some((p) => p.code !== null);
        const text = copiedList(status, at);
        return (
          <div key={status.shop_id} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className={cn("num min-w-0 font-semibold", status.overdue && "text-warn-ink")}>{line}</p>
              {status.prices.length > 0 && (
                <Button size="lg" icon={<Copy className="size-6" aria-hidden />} onClick={() => void copy(text, status.prices.length)} className="max-sm:w-full">
                  {COPY_KEY}
                </Button>
              )}
            </div>
            {status.prices.length > 0 && failed === text && (
              <div role="alert" className="flex flex-col gap-2">
                <p className="font-semibold text-alert-ink">{COPY_FAILED}</p>
                <pre className="num rounded-card border border-line bg-surface p-3 font-sans whitespace-pre-wrap select-all">{text}</pre>
              </div>
            )}
            {status.prices.length > 0 && (
              <>
                <table className="num w-full border-separate border-spacing-0 rounded-card border border-line bg-surface">
                  <caption className="sr-only">{line}</caption>
                  <thead>
                    <tr className="h-9 text-sm font-semibold text-ink-muted">
                      {withCode && (
                        <th scope="col" className="w-24 pl-4 text-left font-semibold max-sm:w-12 max-sm:pl-3">
                          Código
                        </th>
                      )}
                      <th scope="col" className={cn("px-3 text-left font-semibold max-sm:px-2", !withCode && "pl-4 max-sm:pl-3")}>
                        Producto
                      </th>
                      <th scope="col" className="w-28 px-3 text-right font-semibold max-sm:w-16 max-sm:px-2">
                        Antes, €
                      </th>
                      <th scope="col" className="w-28 pr-4 pl-3 text-right font-semibold max-sm:w-20 max-sm:pr-3 max-sm:pl-2">
                        Ahora, €
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...status.prices].sort(byShelfCode).map((row) => (
                      <Rows key={row.product_id} row={row} withCode={withCode} />
                    ))}
                  </tbody>
                </table>
                <p className="num text-sm text-ink-muted">{tableFoot(status.prices)}</p>
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}
