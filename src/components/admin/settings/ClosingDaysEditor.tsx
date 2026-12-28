"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { theShops } from "@/lib/admin/shop-words";
import { cn } from "@/lib/cn";
import { WEEK, type ShopClosingDays } from "@/lib/closing-days";
import type { ShopId } from "@/lib/contracts";
import { WEEKDAY_NAMES_ES } from "@/lib/time";
import { saveClosingDays } from "./actions";

/** The weekdays each shop does not open: tap to mark, then save all shops at once. */
export function ClosingDaysEditor({ shops }: { shops: readonly ShopClosingDays[] }) {
  const router = useRouter();
  const [closed, setClosed] = useState<number[][]>(() => shops.map((s) => s.weekdays ?? []));
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const names = shops.map((s) => displayShopName([{ id: s.id as ShopId, name: s.name }], s.id));
  const neverOpen = names.filter((_, i) => closed[i].length === WEEK.length);

  const toggle = (shop: number, day: number) => {
    setResult(null);
    setClosed((all) => all.map((days, i) => (i !== shop ? days : days.includes(day) ? days.filter((d) => d !== day) : [...days, day])));
  };
  const save = () =>
    startSaving(async () => {
      const response = await saveClosingDays({ shops: shops.map((s, i) => ({ shop_id: s.id as ShopId, weekdays: closed[i] })) });
      setResult(response.ok ? { ok: true, text: "Días de cierre guardados." } : { ok: false, text: response.error.message });
      if (response.ok) router.refresh();
    });

  return (
    <div className="flex flex-col items-start gap-4">
      <div className="flex flex-col gap-3">
        {names.map((name, i) => (
          <fieldset key={shops[i].id} className="md:flex md:items-center md:gap-4">
            <legend className="mb-1 font-semibold md:float-left md:mb-0 md:w-32 md:leading-16">{name}</legend>
            <div className="flex flex-wrap gap-2">
              {WEEK.map((day) => {
                const marked = closed[i].includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={marked}
                    aria-label={`${name}, ${WEEKDAY_NAMES_ES[day]}`}
                    onClick={() => toggle(i, day)}
                    className={cn(
                      "min-h-16 min-w-16 rounded-key border px-2 font-semibold transition-transform duration-75 active:scale-[0.98]",
                      marked ? "border-ink bg-ink text-white" : "border-line bg-surface text-ink active:bg-canvas",
                    )}
                  >
                    {WEEKDAY_NAMES_ES[day].slice(0, 3)}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
      {neverOpen.length > 0 && (
        <Notice tone="warn">
          {theShops(neverOpen)} {neverOpen.length === 1 ? "tiene" : "tienen"} que abrir algún día.
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:w-full">
        <Button variant="primary" size="lg" onClick={save} loading={saving} disabled={neverOpen.length > 0} className="max-sm:w-full">
          Guardar días de cierre
        </Button>
        {result !== null && (
          <p role="status" className={result.ok ? "text-ink" : "font-semibold text-alert-ink"}>
            {result.text}
          </p>
        )}
      </div>
    </div>
  );
}
