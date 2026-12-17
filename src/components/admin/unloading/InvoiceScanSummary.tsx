"use client";

import { AlertTriangle, FileText, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { cn } from "@/lib/cn";
import type { ParseInvoicesResponse } from "@/lib/contracts";
import { CRATE_WORDS, formatCostPerKg, formatCount, formatInt, formatKg, kgToGrams } from "@/lib/money";

type ScanIssue = ParseInvoicesResponse["errors"][number];

/** Issues about a file that WAS read: shown as warnings, not as unreadable files. */
const WARNING_CODES: ReadonlySet<string> = new Set(["DUPLICATE_LINES_NOT_SAVED"]);

/** Result of "Scan Facturas": invoices, lines (needs_review highlighted), duplicates and per-file errors. */
export function InvoiceScanSummary({ result, onClose }: { result: ParseInvoicesResponse; onClose: () => void }) {
  const warnings = result.errors.filter((e) => WARNING_CODES.has(e.code));
  const unreadable = result.errors.filter((e) => !WARNING_CODES.has(e.code));
  const lineCount = result.invoices.reduce((acc, inv) => acc + inv.lines.length, 0);
  const reviewCount = result.invoices.reduce((acc, inv) => acc + inv.lines.filter((l) => l.needs_review).length, 0);

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Facturas leídas</h2>
          <p className="num text-ink-muted">
            {formatCount(result.invoices.length, { one: "factura", other: "facturas" })} · {formatCount(lineCount, { one: "línea", other: "líneas" })}
            {reviewCount > 0 && <span className="font-semibold text-warn"> · {formatInt(reviewCount)} para revisar</span>}
          </p>
        </div>
        <IconButton label="Cerrar resumen" icon={<X aria-hidden />} onClick={onClose} />
      </div>

      {unreadable.length > 0 && (
        <Notice tone="error" title="Archivos que no se han podido leer">
          <IssueList issues={unreadable} />
        </Notice>
      )}

      {warnings.length > 0 && (
        <Notice tone="warn" title="Líneas sin guardar">
          <IssueList issues={warnings} />
        </Notice>
      )}

      {result.invoices.map((inv) => (
        <section key={inv.invoice_id} className="flex flex-col gap-2 rounded-2xl border border-line p-3">
          <header className="flex flex-wrap items-center gap-2">
            <FileText className="size-5 text-ink-muted" aria-hidden />
            <h3 className="font-bold">{inv.supplier_name}</h3>
            {inv.invoice_number && <span className="num text-sm text-ink-muted">nº {inv.invoice_number}</span>}
            {inv.duplicate && <Badge tone="warn">Ya escaneada</Badge>}
          </header>
          {inv.duplicate && <p className="text-sm text-warn">Esta factura ya estaba registrada: no se ha duplicado.</p>}
          <ul className="flex flex-col gap-2">
            {inv.lines.map((l) => (
              <li
                key={l.invoice_line_id}
                className={cn("rounded-xl border px-3 py-2", l.needs_review ? "border-warn/40 bg-warn-soft" : "border-line bg-canvas")}
              >
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {l.needs_review && <AlertTriangle className="size-5 text-warn" aria-label="Revisar" />}
                  {l.normalized_product_name}
                  {l.brand_on_invoice && <span className="text-sm font-normal text-ink-muted">· Marca {l.brand_on_invoice}</span>}
                </p>
                <p className="num text-sm text-ink-muted">
                  {formatCount(l.crates_bought, CRATE_WORDS)} · {formatKg(kgToGrams(l.total_weight_kg))} · {formatCostPerKg(l.cost_per_kg)}
                </p>
                {l.needs_review && l.review_reasons.length > 0 && <p className="text-sm text-warn">{l.review_reasons.join(" · ")}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Card>
  );
}

function IssueList({ issues }: { issues: readonly ScanIssue[] }) {
  return (
    <ul className="mt-1 list-disc pl-5">
      {issues.map((e, i) => (
        <li key={`${e.file}-${i}`}>
          <span className="font-semibold">{e.file}</span>: {e.message}
        </li>
      ))}
    </ul>
  );
}
