"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { useMutation } from "@/hooks/useMutation";
import { cn } from "@/lib/cn";
import type { ActionResult } from "@/lib/contracts";

export interface UndoRowProps {
  /** What was recorded. */
  children: ReactNode;
  /** "anulada a las 22:10": the line stays, grey, and is out of every sum. */
  undone?: string | null;
  /** Left out for a record that cannot be taken back here. */
  undo?: {
    /** "¿Anular 3,000 kg de Plátano de Canarias?" */
    question: string;
    /** What becomes of the sums. */
    text: string;
    /** "Anular merma" */
    verb: string;
    run: () => Promise<ActionResult<unknown>>;
  } | null;
  /** The PIN screen that comes back here. */
  signInHref: string;
}

/**
 * The one way the owner takes a record back: a key in its own row, the question in the same place, and afterwards
 * the line stays with its hour. Waste, a count, a total, the drawer.
 */
export function UndoRow({ children, undone = null, undo = null, signInHref }: UndoRowProps) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const take = useMutation((run: () => Promise<ActionResult<unknown>>) => run());
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (asking) question.current?.focus();
  }, [asking]);

  const confirm = async () => {
    if (!undo) return;
    const done = await take.run(undo.run);
    if (!done.ok) return;
    setAsking(false);
    router.refresh();
  };
  return (
    <li className="flex flex-col gap-2 py-2">
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className={cn("num min-w-0 flex-1 basis-52", undone !== null && "text-ink-muted")}>
          {children}
          {undone !== null && <p className="text-sm">{undone}</p>}
        </div>
        {undo && undone === null && !asking && (
          <Button
            onClick={() => {
              take.reset();
              setAsking(true);
            }}
            aria-label={undo.question.replace(/^¿|\?$/g, "")}
          >
            Anular
          </Button>
        )}
      </div>
      {undo && undone === null && asking && (
        <div className="flex flex-col gap-3 pb-2">
          <p ref={question} tabIndex={-1} className="num outline-none">
            <span className="font-semibold">{undo.question}</span> {undo.text}
          </p>
          <div className="flex flex-wrap justify-end gap-3 max-sm:*:flex-1">
            <Button disabled={take.pending} onClick={() => setAsking(false)}>
              Cancelar
            </Button>
            <Button variant="danger" loading={take.pending} onClick={() => void confirm()}>
              {undo.verb}
            </Button>
          </div>
        </div>
      )}
      {take.error && <ErrorNotice error={take.error} signInHref={signInHref} />}
    </li>
  );
}
