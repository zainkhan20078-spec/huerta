"use client";

import { ChevronRight, PencilLine } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { loginHref } from "@/lib/auth/login-href";
import { keepTogether, UNKNOWN } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import type { ShopId } from "@/lib/contracts";
import { useMutation } from "@/hooks/useMutation";
import type { EveningTable } from "@/lib/day-close/evening";
import type { ShopEvening } from "@/lib/day-close/shop-evening";
import { markShopNotOpened } from "./actions";
import { ShopEveningDialog } from "./ShopEveningDialog";

const HEAD = "h-9 px-2 text-sm font-semibold text-ink-muted first:pl-4 last:pr-4";
const CELL = "h-9 px-2 first:pl-4 last:pr-4";

/**
 * "Las tiendas": each shop's day on one row, under it what its figures do not say, and the keys. A tap on the row
 * opens that shop's evening, where it could be read.
 */
export function ShopEvenings({ table, evenings = [], open = null }: { table: EveningTable; evenings?: readonly ShopEvening[]; open?: number | null }) {
  const [opened, setOpened] = useState<number | null>(open);
  const evening = evenings.find((e) => e.shopId === opened);
  const router = useRouter();
  const mark = useMutation(markShopNotOpened);
  const close = async (shopId: ShopId) => {
    const done = await mark.run({ shop_id: shopId, day: table.day, did_not_open: true });
    if (done.ok) router.refresh();
  };
  return (
    <section aria-labelledby="evenings-heading">
      <h2 id="evenings-heading" className="mb-3 text-xl font-bold">
        Las tiendas
      </h2>
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <table className="num w-full border-collapse">
          <caption className="sr-only">El día de cada tienda</caption>
          <thead>
            <tr>
              <th scope="col" className={cn(HEAD, "text-left")}>
                Tienda
              </th>
              {table.heads.map((head) => (
                <th key={head} scope="col" className={cn(HEAD, "text-right")}>
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => {
              const hasKeys = row.notOpened || row.totalHref !== null;
              const opens = evenings.some((e) => e.shopId === row.shopId);
              return (
                <Fragment key={row.shopId}>
                  <tr className={cn("border-t border-line", opens && "relative active:bg-canvas")}>
                    <th scope="row" className={cn(CELL, "text-left font-semibold", opens && "h-16")}>
                      {opens ? (
                        // The whole row is the key.
                        <button type="button" onClick={() => setOpened(row.shopId)} className="flex items-center gap-1 text-left after:absolute after:inset-0">
                          {row.name}
                          <ChevronRight className="size-6 shrink-0 text-ink-muted print:hidden" aria-hidden />
                        </button>
                      ) : (
                        row.name
                      )}
                    </th>
                    {row.cells.map((cell, i) => (
                      <td key={i} className={cn(CELL, "text-right", cell.text === UNKNOWN && "text-ink-muted", cell.warn && "font-semibold text-warn-ink")}>
                        {cell.text}
                      </td>
                    ))}
                  </tr>
                  {(row.line !== null || hasKeys) && (
                    <tr>
                      <td colSpan={table.heads.length + 1} className="px-4 pb-2">
                        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                          {row.line !== null && <p className={cn("text-sm", row.warn ? "text-warn-ink" : "text-ink-muted")}>{keepTogether(row.line)}</p>}
                          {hasKeys && (
                            <div className="ml-auto flex flex-wrap justify-end gap-2 max-sm:w-full max-sm:flex-col print:hidden">
                              {row.notOpened && (
                                <Button size="lg" disabled={mark.pending} onClick={() => close(row.shopId as ShopId)}>
                                  No abrió ese día
                                </Button>
                              )}
                              {row.totalHref !== null && (
                                <ButtonLink href={row.totalHref} size="lg" icon={<PencilLine className="size-6" aria-hidden />}>
                                  Apuntar el total
                                </ButtonLink>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {table.total !== null && (
              <tr className="border-t border-ink font-bold">
                <th scope="row" className={cn(CELL, "text-left font-bold")}>
                  {table.total.label}
                </th>
                {table.total.cells.map((text, i) => (
                  <td key={i} className={cn(CELL, "text-right")}>
                    {text}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {table.note && <p className="mt-2 text-sm text-ink-muted">{table.note}</p>}
      {evening && <ShopEveningDialog evening={evening} onClose={() => setOpened(null)} />}
      {mark.error && (
        <div className="mt-2">
          <ErrorNotice error={mark.error} signInHref={loginHref(`/admin/cierre?dia=${table.day}`)} />
        </div>
      )}
    </section>
  );
}
