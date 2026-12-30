"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { z } from "zod";
import { keepTogether } from "@/lib/admin/figures";
import { SEEN_KEY } from "@/lib/client/owner-keys";
import { changeSentence, isCloseSeen, type SeenDay } from "@/lib/day-close/changed";
import { log } from "@/lib/log";

/** Days remembered; older ones are forgotten. */
const KEPT_DAYS = 14;

const SeenSchema = z.record(z.string(), z.object({ at: z.string(), shops: z.array(z.object({ name: z.string(), tickets: z.number(), grams: z.number(), cents: z.number(), typed: z.boolean().optional() })) }));

/** What had been seen when this page was opened: read once, so writing today's figures does not hide the notice. Gone with "Salir". */
const opened = new Map<string, SeenDay | null>();
if (typeof window !== "undefined") window.addEventListener("storage", ({ key, newValue }) => (key === null || key === SEEN_KEY) && newValue === null && opened.clear());

function readAll(): Record<string, SeenDay> {
  try {
    return SeenSchema.safeParse(JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "{}")).data ?? {};
  } catch (err) {
    log.warn("day_close.seen_unreadable", {}, err);
    return {};
  }
}

function seenBefore(day: string): SeenDay | null {
  if (!opened.has(day)) opened.set(day, readAll()[day] ?? null);
  return opened.get(day) ?? null;
}

function remember(day: string, now: SeenDay): void {
  const days = Object.entries({ ...readAll(), [day]: now }).sort(([a], [b]) => b.localeCompare(a));
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(days.slice(0, KEPT_DAYS))));
  } catch (err) {
    log.warn("day_close.seen_not_kept", {}, err);
  }
}

const never = () => () => {};

/** Says so when sales arrived after the owner last looked at this day's close. */
export function ChangedSinceSeen({ day, now }: { day: string; now: SeenDay }) {
  const before = useSyncExternalStore(never, () => seenBefore(day), () => null);
  const sentence = changeSentence(before, now);

  useEffect(() => {
    if (isCloseSeen(day, now.at)) remember(day, now);
  }, [day, now]);

  if (sentence === null) return null;
  return (
    <p role="status" className="num mt-3 flex max-w-[40rem] gap-2 rounded-card border border-warn/40 bg-warn-soft px-4 py-3 text-warn-ink">
      <TriangleAlert className="size-6 shrink-0" aria-hidden />
      <span>{keepTogether(sentence)}</span>
    </p>
  );
}
