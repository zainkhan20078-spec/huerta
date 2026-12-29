"use client";

import { useState } from "react";
import { AskPanel, type AskAnswer } from "@/components/pos/closing/AskPanel";
import { QUESTION_WORDS, type Choice } from "@/lib/closing/question-words";
import type { Entry } from "@/lib/offline/outbox";
import { useTill } from "../till-context";
import { EntryRefusal } from "./EntryRefusal";

/** What the server needs a person to say about an entry. The answer sends it again, with the same id. */
export function EntryQuestion({ entry, onCorrect, onDone, takesFocus = false }: { entry: Entry; onCorrect?: () => void; onDone?: () => void; takesFocus?: boolean }) {
  const { outbox, closing } = useTill();
  const [problem, setProblem] = useState<string | null>(null);
  const words = entry.question && QUESTION_WORDS[entry.question.question]?.(entry.question.data, entry.event, closing);
  // A question nobody has written words for: it can only be taken away.
  if (!words) return <EntryRefusal entry={entry} onDone={onDone} />;

  const run = (work: Promise<void>) => work.then(onDone, (err: unknown) => setProblem(err instanceof Error ? err.message : String(err)));
  const answer = (choice: Choice): AskAnswer => ({
    label: choice.label,
    onPress: () => {
      if ("payload" in choice) void run(outbox.revise(entry.id, choice.payload, entry.label));
      else if (choice.then === "remove") void run(outbox.remove(entry.id));
      else onCorrect?.();
    },
  });
  return (
    <>
      <AskPanel
        question={words.question}
        text={words.text}
        sum={words.sum}
        answers={[answer(words.answers[0]), answer(words.answers[1])]}
        quiet={words.quiet && answer(words.quiet)}
        note={words.note}
        english={words.english}
        takesFocus={takesFocus}
      />
      {problem && (
        <p role="alert" className="font-semibold text-alert-ink">
          {problem}
        </p>
      )}
    </>
  );
}
