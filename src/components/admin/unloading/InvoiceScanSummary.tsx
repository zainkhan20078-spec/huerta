"use client";

import { X } from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { eur, kg } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import type { ParseInvoicesResponse } from "@/lib/contracts";
import { isIvaRate } from "@/lib/admin/rates";
import { formatCount, formatInt, formatPercent, kgToGrams, toCents } from "@/lib/money";

type ScanIssue = ParseInvoicesResponse["errors"][number];
type ScannedInvoice = ParseInvoicesResponse["invoices"][number];

/** Issues about a file that WAS read: lines not saved, each saying why. Not unreadable files. */
const WARNING_CODES: ReadonlySet<string> = new Set(["DUPLICATE_LINES_NOT_SAVED", "INVALID_LINE"]);

const HEAD = "h-9 px-2 text-sm font-semibold text-ink-muted first:pl-4 last:pr-4";
const CELL = "h-10 border-t border-line px-2 first:pl-4 last:pr-4";
const FIGURE = "text-right";

/** The lines of one invoice as it was read; what did not read well says why under its name. */
function InvoiceTable({ invoice }: { invoice: ScannedInvoice }) {
  return (
    <section aria-label={invoice.supplier_name} className="max-w-[62rem]">
      <h3 className="font-semibold">{invoice.supplier_name}</h3>
      <p className="num mb-2 text-sm text-ink-muted">
        {[
          ...(invoice.invoice_number ? [`Factura ${invoice.invoice_number}.`] : []),
          ...(invoice.duplicate ? ["Esta factura ya estaba registrada: no se ha duplicado."] : []),
        ].join(" ")}
      </p>
      <table className="num w-full border-separate border-spacing-0 rounded-card border border-line bg-surface">
        <caption className="sr-only">Lo que se ha leído de la factura de {invoice.supplier_name}</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(HEAD, "text-left")}>
              Producto
            </th>
            <th scope="col" className={cn(HEAD, FIGURE)}>
              Cajas
            </th>
            <th scope="col" className={cn(HEAD, FIGURE)}>
              Kilos
            </th>
            <th scope="col" className={cn(HEAD, FIGURE)}>
              Coste, €/kg
            </th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l) => (
            <tr key={l.invoice_line_id}>
              <th scope="row" className={cn(CELL, "py-1 text-left font-semibold")}>
                {l.normalized_product_name}
                {l.brand_on_invoice && <span className="text-sm font-normal text-ink-muted max-sm:block sm:ml-2">Marca {l.brand_on_invoice}</span>}
                {l.iva_printed != null && !isIvaRate(l.iva_printed) && (
                  <span className="block text-sm font-normal text-warn-ink">La factura dice {formatPercent(l.iva_printed)}. ¿Qué IVA lleva?</span>
                )}
                {l.needs_review && (
                  <span className="block text-sm font-normal text-warn-ink">{l.review_reasons.length > 0 ? l.review_reasons.join(". ") : "Revisa esta línea"}</span>
                )}
              </th>
              <td className={cn(CELL, FIGURE)}>{formatInt(l.crates_bought)}</td>
              <td className={cn(CELL, FIGURE)}>{kg(kgToGrams(l.total_weight_kg))}</td>
              <td className={cn(CELL, FIGURE)}>{eur(toCents(l.cost_per_kg))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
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

/** Result of "Escanear facturas": what was read, what to check, and the files that could not be. */
export function InvoiceScanSummary({ result, onClose }: { result: ParseInvoicesResponse; onClose: () => void }) {
  const warnings = result.errors.filter((e) => WARNING_CODES.has(e.code));
  const packaged = result.errors.filter((e) => e.code === "PACKAGED_LINE");
  const unreadable = result.errors.filter((e) => !WARNING_CODES.has(e.code) && e.code !== "PACKAGED_LINE");
  const lineCount = result.invoices.reduce((acc, inv) => acc + inv.lines.length, 0) + packaged.length;
  const reviewCount = result.invoices.reduce((acc, inv) => acc + inv.lines.filter((l) => l.needs_review).length, 0);

  return (
    <section aria-labelledby="scan-heading" className="flex flex-col gap-4">
      <div className="flex max-w-[62rem] items-center justify-between gap-3">
        <div>
          <h2 id="scan-heading" className="text-xl font-bold">
            Facturas leídas
          </h2>
          <p className="num text-ink-muted">
            {formatCount(result.invoices.length, { one: "factura", other: "facturas" })} con {formatCount(lineCount, { one: "línea", other: "líneas" })}
            {reviewCount > 0 && `, ${formatInt(reviewCount)} por revisar`}.
          </p>
        </div>
        <IconButton label="Cerrar resumen" variant="secondary" icon={<X aria-hidden />} onClick={onClose} />
      </div>

      {unreadable.length > 0 && (
        <div className="max-w-[40rem]">
          <Notice tone="error" title="Archivos que no se han podido leer">
            <IssueList issues={unreadable} />
          </Notice>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="max-w-[40rem]">
          <Notice tone="warn" title="Líneas sin guardar">
            <IssueList issues={warnings} />
          </Notice>
        </div>
      )}
      {packaged.length > 0 && (
        <div className="max-w-[40rem]">
          <Notice tone="info" title="Envasados añadidos a «Por publicar»">
            <IssueList issues={packaged} />
          </Notice>
        </div>
      )}
      {result.invoices.filter((inv) => inv.lines.length > 0 || inv.duplicate).map((inv) => (
        <InvoiceTable key={inv.invoice_id} invoice={inv} />
      ))}
    </section>
  );
}
