"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { Entry } from "@/lib/offline/outbox";
import { mendOf, removeQuestion } from "@/lib/pos/pending-words";
import { useTill } from "../till-context";

/**
 * Why the server did not take an entry, and what can be done: correct it in its own form, send it again as it
 * was, or take it away, which is asked once, here. `onCorrect` is left out where no form can open it.
 */
export function EntryRefusal({ entry, onCorrect, onDone }: { entry: Entry; onCorrect?: () => void; onDone?: () => void }) {
  const { outbox } = useTill();
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (work: Promise<void>) => work.then(onDone, (err: unknown) => setProblem(err instanceof Error ? err.message : String(err)));
  const mend = mendOf(entry);

  if (asking) {
    const { question, text } = removeQuestion(entry);
    return (
      <>
        <p className="num" role="alert">
          <span className="font-semibold">{question}</span> {text}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => setAsking(false)}>No</Button>
          <Button variant="danger" onClick={() => void run(outbox.remove(entry.id))}>
            Sí, quitar
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <p className="font-semibold text-alert-ink">{problem ?? entry.refusal?.message ?? "El servidor no lo ha aceptado."}</p>
      <div className="grid grid-cols-2 gap-3">
        <Button onClick={() => setAsking(true)}>Quitar</Button>
        {mend === "retry" && <Button onClick={() => void run(outbox.retry(entry.id))}>Reintentar</Button>}
        {mend === "correct" && onCorrect && <Button onClick={onCorrect}>Corregir</Button>}
      </div>
    </>
  );
}
