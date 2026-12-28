"use client";

import { Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";
import { WEEK, type ShopClosingDays } from "@/lib/closing-days";
import { WEEKDAY_NAMES_ES } from "@/lib/time";
import { saveClosingDays } from "./actions";

/** The weekdays each shop does not open: tap to mark, then save all shops at once. */
export function ClosingDaysEditor({ shops }: { shops: readonly ShopClosingDays[] }) {
  const router = useRouter();
  const [closed, setClosed] = useState<number[][]>(() => shops.map((s) => s.weekdays ?? []));
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const neverOpens = shops.filter((_, i) => closed[i].length === WEEK.length).map((s) => s.name);

  const toggle = (shop: number, day: number) => {
    setResult(null);
    setClosed((all) => all.map((days, i) => (i !== shop ? days : days.includes(day) ? days.filter((d) => d !== day) : [...days, day])));
  };
  const save = () =>
    startSaving(async () => {
      const response = await saveClosingDays({ shops: shops.map((s, i) => ({ shop_id: s.id as 1 | 2 | 3, weekdays: closed[i] })) });
      setResult(response.ok ? { ok: true, text: "Guardado." } : { ok: false, text: response.error.message });
      if (response.ok) router.refresh();
    });

  return (
    <div className="flex flex-col gap-4">
      {shops.map((shop, i) => (
        <fieldset key={shop.id} className="flex flex-col gap-2">
          <legend className="mb-2 font-semibold">{shop.name}: días que no abre</legend>
          <div className="flex flex-wrap gap-2">
            {WEEK.map((day) => (
              <button
                key={day}
                type="button"
                aria-pressed={closed[i].includes(day)}
                aria-label={`${shop.name}, ${WEEKDAY_NAMES_ES[day]}`}
                onClick={() => toggle(i, day)}
                className={cn(
                  "min-h-16 min-w-16 rounded-key border px-2 font-semibold transition-transform duration-75 active:scale-[0.98]",
                  closed[i].includes(day) ? "border-primary bg-primary text-on-primary" : "border-line bg-surface text-ink",
                )}
              >
                {WEEKDAY_NAMES_ES[day].slice(0, 3)}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      {neverOpens.length > 0 && <Notice tone="warn">{neverOpens.join(", ")}: tiene que abrir algún día.</Notice>}
      <Button variant="primary" onClick={save} loading={saving} disabled={neverOpens.length > 0} icon={<Save className="size-5" aria-hidden />} className="self-start">
        Guardar días de cierre
      </Button>
      {result !== null && (
        <p role="status" className={cn("font-semibold", result.ok ? "text-primary-press" : "text-alert-ink")}>
          {result.text}
        </p>
      )}
    </div>
  );
}
