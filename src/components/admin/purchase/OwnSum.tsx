"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { keepTogether, NOTHING } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { CRATE_WORDS, formatInt } from "@/lib/money";
import { calculatedWord, costSentence, lastBoughtSentence, ownNote } from "@/lib/purchase/order-words";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";

/** A thumb that opened the sheet must not change a number with the same touch. */
const DEAF_MS = 400;

/** Its keys are deaf for the first moment. */
export function Deaf({ children }: { children: ReactNode }) {
  const [since] = useState(() => Date.now());
  return (
    <div
      onClickCapture={(e) => {
        if (Date.now() - since >= DEAF_MS) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}

/** His number inside the product's sum, the only place where it can be changed; under it, where it stands. */
export function OwnSum({ row, view, onWrite }: { row: PurchaseRow; view: PurchaseView; onWrite: (productId: string, crates: number | null) => void }) {
  const order = view.order!;
  const own = row.own!;
  const note = ownNote(row);
  const cost = order.money ? costSentence(row) : null;
  return (
    <div className="flex flex-col gap-2 border-b border-line px-5 pt-1 pb-3">
      {order.writing && <NumberStepper key={row.id} label={`Cajas de ${row.name}`} value={row.crates} max={10_000} unit={CRATE_WORDS} size="lg" onChange={(n) => n !== row.crates && onWrite(row.id, n)} />}
      {own.calculated === null && (
        <p className="text-sm text-ink-muted">
          Calculado {NOTHING}. {lastBoughtSentence(row)}
        </p>
      )}
      {note !== null && <p className={cn("font-semibold", note.amber && "self-start rounded-tag bg-warn-soft px-2 text-warn-ink")}>{note.text}</p>}
      {cost !== null && <p className="text-sm text-ink-muted">{keepTogether(cost)}</p>}
      {order.writing && own.mine !== null && own.calculated !== null && own.mine !== own.calculated && (
        <Button size="lg" onClick={() => onWrite(row.id, null)}>
          Usar la {calculatedWord(row).toLowerCase().replace(/o$/, "a")}, {formatInt(own.calculated)}
        </Button>
      )}
    </div>
  );
}
