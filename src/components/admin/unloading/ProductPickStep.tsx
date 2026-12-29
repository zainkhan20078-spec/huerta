"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { candidateChoices, invoiceDayWords, otherChoices, pickLineNotice, type LineChoice } from "@/lib/admin/drafts";
import type { DraftLineDto } from "@/lib/admin/types";
import type { AnalyzeCratePhotoResponse } from "@/lib/contracts";
import { formatInt } from "@/lib/money";

export interface ProductPickStepProps {
  analysis: AnalyzeCratePhotoResponse;
  /** Every line that can receive crates: drafts and open (recently published) lines. */
  lines: readonly DraftLineDto[];
  onPick: (invoiceLineId: string) => void;
}

function ChoiceRow({ choice, onPick }: { choice: LineChoice; onPick: (id: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(choice.invoice_line_id)}
        className="flex min-h-20 w-full select-none items-center justify-between gap-3 rounded-key border border-line bg-surface px-4 py-3 text-left shadow-key transition-transform duration-75 active:scale-[0.98] active:bg-canvas active:shadow-none"
      >
        <span className="min-w-0">
          <span className="block text-lg font-semibold">{choice.product_name}</span>
          <span className="block text-sm text-ink-muted">
            {[
              choice.brand_name && `Marca ${choice.brand_name}`,
              choice.supplier_name && `${choice.brand_name ? "de" : "De"} ${choice.supplier_name}`,
              invoiceDayWords(choice.invoice_date).replace(/^f/, choice.brand_name || choice.supplier_name ? "f" : "F"),
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
          {choice.published && <span className="block text-sm text-ink-muted">Ya publicado</span>}
        </span>
        <span className="shrink-0 text-right">
          <span className="num cartel block text-2xl">{formatInt(choice.remaining)}</span>
          <span className="block text-sm text-ink-muted">{choice.remaining === 1 ? "caja pendiente" : "cajas pendientes"}</span>
        </span>
      </button>
    </li>
  );
}

/**
 * First step of the crate scan when the photo does not settle it (or the owner taps "Cambiar
 * producto"): the likeliest products first, then every other line with crates left on demand.
 */
export function ProductPickStep({ analysis, lines, onPick }: ProductPickStepProps) {
  const [showOthers, setShowOthers] = useState(false);
  const candidates = candidateChoices(analysis, lines);
  const others = otherChoices(lines, new Set(candidates.map((c) => c.invoice_line_id)));

  return (
    <>
      <Notice tone="warn">{pickLineNotice(analysis, lines)}</Notice>
      {candidates.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Productos sugeridos">
          {candidates.map((c) => (
            <ChoiceRow key={c.invoice_line_id} choice={c} onPick={onPick} />
          ))}
        </ul>
      )}
      {others.length > 0 &&
        (showOthers ? (
          <section aria-labelledby="other-lines" className="flex flex-col gap-2">
            <h3 id="other-lines" className="text-base font-bold">
              Otros productos
            </h3>
            <ul className="flex flex-col gap-2">
              {others.map((c) => (
                <ChoiceRow key={c.invoice_line_id} choice={c} onPick={onPick} />
              ))}
            </ul>
          </section>
        ) : (
          <Button variant="secondary" size="lg" icon={<Search className="size-6" aria-hidden />} onClick={() => setShowOthers(true)}>
            Otro producto
          </Button>
        ))}
      {candidates.length === 0 && others.length === 0 && (
        <Notice tone="warn">No quedan cajas pendientes en ninguna factura. Escanea primero las facturas o añade el producto a mano.</Notice>
      )}
    </>
  );
}
