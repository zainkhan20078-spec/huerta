"use client";

import type { CountLine } from "@/lib/day-close/counts";
import { UndoRow } from "../UndoRow";
import { voidCounts } from "./actions";

/** An opened line of "Recuento": how and when it was counted, and every answer of the evening taken back at once. */
export function UndoCount({ line, signInHref }: { line: Pick<CountLine, "detail" | "undoIds" | "undone" | "question" | "becomes">; signInHref: string }) {
  const { detail, undoIds, undone, question, becomes } = line;
  return (
    <ul>
      <UndoRow undone={undone} signInHref={signInHref} undo={undoIds.length === 0 ? null : { question, text: becomes, verb: "Anular recuento", run: () => voidCounts({ ids: undoIds }) }}>
        {detail.map((sentence) => (
          <p key={sentence} className="text-ink-muted">
            {sentence}
          </p>
        ))}
      </UndoRow>
    </ul>
  );
}
