"use client";

import { useSyncExternalStore } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/Button";
import { useDraft } from "@/hooks/useDraft";
import { closingDayAt, dayIn, shortDay } from "@/lib/closing/closing-day";
import { mergedDay } from "@/lib/closing/merge";
import { eveningOf } from "@/lib/closing/status";
import type { ClosingInfo, ClosingStepId } from "@/lib/closing/types";
import { unfinishedSteps } from "@/lib/closing/unfinished";
import { missingList } from "@/lib/closing/words";
import { useFeatures } from "@/lib/features/client";
import type { Entry } from "@/lib/offline/outbox";
import { useTill } from "../till-context";
import { STEP_FEATURES, STEPS } from "./steps";

/** What of its money the last opening day still lacks; empty = nothing to say. */
export function leftOver(info: ClosingInfo, own: readonly Entry[], today: string, wrongBy: number, steps: readonly ClosingStepId[], tillOn: boolean, charged: number): ClosingStepId[] {
  const day = mergedDay(info, info.previous_day, own, wrongBy);
  return unfinishedSteps(info, day, eveningOf(day, { steps, actor: "staff", current: false, tillOn, entries: own }), today, { day: mergedDay(info, today, own, wrongBy), charged });
}

/** The sales this tablet has taken since 06:00 of `today`, sent or not. */
export const chargedToday = (chargedSince: (from: Date) => { count: number }, today: string): number => chargedSince(new Date(`${today}T06:00:00`)).count;

const never = () => () => undefined;
/** False while the server draws the page: what this tablet has sold is known only on it. */
export const useOnTablet = (): boolean => useSyncExternalStore(never, () => true, () => false);

const HiddenSchema = z.literal("hidden");

/**
 * On the till the next morning: an evening nobody finished, in one line under the header. "Ahora no" hides it for
 * the day. After "Terminar así" there is none: that was an answer.
 */
export function UnfinishedLine({ tillOn, onFinish }: { tillOn: boolean; onFinish: (day: string) => void }) {
  const { shop, clock, closing, outbox, chargedSince } = useTill();
  const on = useFeatures();
  const today = closingDayAt(clock.now());
  const [hidden, hide] = useDraft(shop.id, today, "unfinished", HiddenSchema);
  const onTablet = useOnTablet();
  if (!onTablet || closing === null || hidden !== null) return null;
  const steps = STEPS.map((s) => s.id).filter((id) => on(STEP_FEATURES[id]));
  const missing = leftOver(closing, outbox.entries(), today, clock.wrongBy(), steps, tillOn, chargedToday(chargedSince, today));
  if (missing.length === 0) return null;
  const day = shortDay(dayIn(closing, closing.previous_day).day);
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-warn/40 bg-warn-soft px-4 py-1 text-warn-ink max-sm:px-2">
      <p className="min-w-0 grow basis-60 font-semibold">
        El {day} quedó sin terminar: falta {missingList(missing)}.
      </p>
      <span className="flex gap-2">
        <Button onClick={() => hide("hidden")}>Ahora no</Button>
        <Button onClick={() => onFinish(closing.previous_day)}>Terminar el {day.split(" ")[0]}</Button>
      </span>
    </div>
  );
}
