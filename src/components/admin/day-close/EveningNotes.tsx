"use client";

import { UndoRow } from "@/components/admin/UndoRow";
import { Mark } from "@/components/ui/Mark";
import type { ActionResult } from "@/lib/contracts";
import type { EveningNote, UndoKind } from "@/lib/day-close/shop-evening";
import { voidCashCount, voidCounts, voidScaleTotal, voidWaste } from "./actions";

const UNDO: Record<UndoKind, (ids: string[]) => Promise<ActionResult<null>>> = {
  waste: ([id]) => voidWaste({ id }),
  counts: (ids) => voidCounts({ ids }),
  total: ([id]) => voidScaleTotal({ id }),
  cash: ([id]) => voidCashCount({ id }),
};

/** What was entered in one step, or thrown away, line by line; each with the way to take it back. */
export function EveningNotes({ notes, signInHref }: { notes: readonly EveningNote[]; signInHref: string }) {
  return (
    <ul className="divide-y divide-line">
      {notes.map(({ id, title, figure, detail, mark, undone, undo }) => (
        <UndoRow key={id} undone={undone} undo={undo && { question: undo.question, text: undo.text, verb: undo.verb, run: () => UNDO[undo.kind](undo.ids) }} signInHref={signInHref}>
          <p className="flex flex-wrap justify-between gap-x-3">
            <span>{title}</span>
            <span className="whitespace-nowrap">{figure}</span>
          </p>
          <p className="flex flex-wrap gap-x-3 text-sm text-ink-muted">
            {detail}
            {mark && <Mark text={mark.text} warn={mark.warn} />}
          </p>
        </UndoRow>
      ))}
    </ul>
  );
}
