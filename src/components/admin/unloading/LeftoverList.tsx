"use client";

import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import { useState } from "react";
import { closeLeftovers } from "@/app/admin/unloading/actions";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { useMutation } from "@/hooks/useMutation";
import { remainingCrates } from "@/lib/admin/drafts";
import { keepTogether } from "@/lib/admin/figures";
import { dayWords } from "@/lib/admin/last-purchase";
import { clearedWords, LEFTOVER_REASON_WORDS, leftoverSummary } from "@/lib/admin/leftovers";
import type { ClearedLine, DraftLineDto } from "@/lib/admin/types";
import { cn } from "@/lib/cn";
import { CRATE_WORDS, formatCount } from "@/lib/money";
import { madridToday } from "@/lib/time";
import { UNLOADING_SIGN_IN } from "./sign-in";

const ROW = "flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 text-left";

interface Entry {
  key: string;
  text: string;
  ids: string[];
  back: string;
}

/** What was taken off this week; those cleared together are one entry, with one way back. */
export function clearedEntries(cleared: readonly ClearedLine[]): Entry[] {
  const out: Entry[] = [];
  const together = new Map<string, ClearedLine[]>();
  for (const line of cleared) {
    if (line.reason !== "cleared") out.push({ key: line.invoice_line_id, text: clearedWords(line), ids: [line.invoice_line_id], back: `${line.product_name}, otra vez en la lista` });
    else together.set(line.closed_at, [...(together.get(line.closed_at) ?? []), line]);
  }
  for (const [at, lines] of together) {
    const crates = formatCount(lines.reduce((sum, l) => sum + l.crates, 0), CRATE_WORDS);
    const products = formatCount(lines.length, { one: "producto", other: "productos" });
    out.push({ key: at, text: `${products}, ${crates}, ${LEFTOVER_REASON_WORDS.cleared}`, ids: lines.map((l) => l.invoice_line_id), back: `${crates}, otra vez en la lista` });
  }
  return out;
}

/**
 * Crates of other days that were never unloaded, folded into one line. Where no crate was ever
 * scanned every delivery is left over, so the list stays folded and only counts.
 */
export function LeftoverList({
  lines,
  cleared,
  canOpen,
  onPick,
  onDone,
}: {
  lines: readonly DraftLineDto[];
  cleared: readonly ClearedLine[];
  canOpen: boolean;
  onPick: (invoiceLineId: string) => void;
  onDone: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const close = useMutation(closeLeftovers);
  const today = madridToday();
  const crates = formatCount(
    lines.reduce((sum, l) => sum + remainingCrates(l), 0),
    CRATE_WORDS,
  );
  const shown = open && canOpen;
  const entries = clearedEntries(cleared);

  const clearAll = async () => {
    const outcome = await close.run({ invoice_line_ids: lines.map((l) => l.invoice_line_id), reason: "cleared" });
    if (!outcome.ok) return;
    setConfirming(false);
    setOpen(false);
    onDone(`${crates} fuera de la lista`);
  };
  const bringBack = async (entry: Entry) => {
    const outcome = await close.run({ invoice_line_ids: entry.ids, reason: null });
    if (outcome.ok) onDone(entry.back);
  };

  const heading = (
    <span className="min-w-0">
      <span className="block text-lg font-bold">Cajas de otros días sin descargar</span>
      {lines.length > 0 && <span className="num block text-ink-muted">{canOpen ? leftoverSummary(lines, today) : `${crates}.`}</span>}
    </span>
  );
  const clearKey = (
    <Button size="lg" disabled={close.pending} onClick={() => setConfirming(true)} className="max-sm:w-full">
      Quitarlas todas
    </Button>
  );
  const Chevron = shown ? ChevronUp : ChevronDown;

  return (
    <section aria-label="Cajas de otros días sin descargar" className="max-w-[62rem] rounded-card border border-line bg-surface">
      {canOpen && lines.length > 0 ? (
        <h2>
          <button type="button" aria-expanded={shown} onClick={() => setOpen(!open)} className={ROW}>
            {heading}
            <Chevron className="size-6 shrink-0 text-ink-muted" aria-hidden />
          </button>
        </h2>
      ) : (
        <div className={cn(ROW, "flex-wrap")}>
          <h2>{heading}</h2>
          {lines.length > 0 && clearKey}
        </div>
      )}
      {shown && (
        <ul>
          {lines.map((l) => (
            <li key={l.invoice_line_id} className="border-t border-line">
              <button type="button" onClick={() => onPick(l.invoice_line_id)} className={ROW}>
                <span className="min-w-0">
                  <span className="font-semibold">{l.product_name}</span>
                  <span className="num text-sm text-ink-muted">{keepTogether(`, del ${dayWords(l.invoice_date, today)}${l.supplier_name ? `, ${l.supplier_name}` : ""}`)}</span>
                </span>
                <span className="num flex shrink-0 items-center gap-1 font-bold">
                  {formatCount(remainingCrates(l), CRATE_WORDS)}
                  <ChevronRight className="size-5 text-ink-muted" aria-hidden />
                </span>
              </button>
            </li>
          ))}
          {lines.length > 1 && <li className="flex justify-end border-t border-line px-4 py-3">{clearKey}</li>}
        </ul>
      )}
      {(shown || lines.length === 0 || !canOpen) && entries.length > 0 && (
        <ul>
          {entries.map((entry) => (
            <li key={entry.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line px-4 py-2">
              <p className="num min-w-0 text-ink-muted">Quitadas esta semana: {entry.text}.</p>
              <Button size="lg" disabled={close.pending} onClick={() => bringBack(entry)}>
                Volver a la lista
              </Button>
            </li>
          ))}
        </ul>
      )}
      {close.error && !confirming && (
        <div className="border-t border-line p-4">
          <ErrorNotice error={close.error} signInHref={UNLOADING_SIGN_IN} />
        </div>
      )}
      {confirming && (
        <Modal
          open
          dismissible={!close.pending}
          onClose={() => setConfirming(false)}
          title={`¿Quitar ${crates} de la lista?`}
          footer={
            <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
              <Button size="lg" disabled={close.pending} onClick={() => setConfirming(false)}>
                Cancelar
              </Button>
              <Button variant="primary" size="lg" loading={close.pending} onClick={clearAll}>
                Quitarlas todas
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            {close.error && <ErrorNotice error={close.error} signInHref={UNLOADING_SIGN_IN} />}
            <p>El stock no cambia. Puedes devolverlas a la lista durante 7 días.</p>
          </div>
        </Modal>
      )}
    </section>
  );
}
