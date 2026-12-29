"use client";

import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { eur, keepTogether } from "@/lib/admin/figures";
import { changeWords, costChange, costSum, dayWords, milli } from "@/lib/admin/last-purchase";
import type { ResolvedDraft } from "@/lib/admin/drafts";
import { lossSentence, shareWords } from "@/lib/admin/pricing";
import { cn } from "@/lib/cn";
import type { IvaRate } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { formatPercent, TAX_PER_MILLE, toCents } from "@/lib/money";
import { RateChooser } from "./RateChooser";

interface Term {
  sign: string;
  label: string;
  note?: string;
  value: string;
  result?: boolean;
}

function terms({ pricing, unit }: ResolvedDraft): Term[] {
  const per = unit ? "€/ud" : "€/kg";
  // Without the case size there is no sum to make.
  const { iva, price, cost } = unit && unit.unitsPerCase === null ? { ...pricing, iva: null } : pricing;
  const printed = { sign: "", label: "En la factura", value: milli(Math.round(cost * 1000)) };
  if (iva === null) {
    return [
      printed,
      { sign: "+", label: "IVA y recargo", note: "Elige el IVA.", value: "s/d" },
      { sign: "=", label: "Te cuesta", value: "s/d", result: true },
      { sign: "=", label: "Precio", value: "s/d", result: true },
    ];
  }
  const sum = costSum(cost, iva, price);
  const loses = sum.gain !== null && sum.gain < 0;
  const share = shareWords(pricing);
  const shareNote = share === null ? undefined : `El ${share}`;

  return [
    { ...printed, value: milli(sum.invoice) },
    { sign: "+", label: `IVA ${formatPercent(iva)} y recargo ${formatPercent(TAX_PER_MILLE[iva] / 10 - iva)}`, value: milli(sum.tax) },
    { sign: "=", label: "Te cuesta", value: milli(sum.cost), result: true },
    {
      sign: loses ? "−" : "+",
      label: loses ? "Pierdes" : "Ganas",
      note: shareNote,
      value: sum.gain === null ? "s/d" : milli(Math.abs(sum.gain)),
    },
    { sign: "=", label: "Precio", value: sum.price === null ? "s/d" : `${milli(sum.price)} ${per}`, result: true },
  ];
}

/** "Última compra: 2,17 €/kg a X, el 26 de diciembre. Ahora sube 0,39 €, un 18 %." */
function lastSentence({ line, pricing }: ResolvedDraft): string {
  const last = line.last_purchase;
  if (!last) return "Primera compra.";
  const percent = costChange(pricing.cost, last.cost_per_kg);
  const words = changeWords(percent);
  const difference = eur(Math.abs(toCents(pricing.cost) - toCents(last.cost_per_kg)));
  const now = words === null || percent === null ? "Ahora cuesta casi lo mismo." : `Ahora ${words.split(" ")[0]} ${difference} €, un ${formatPercent(Math.abs(percent))}.`;
  return `Última compra: ${eur(toCents(last.cost_per_kg))} ${line.unit ? "€/ud" : "€/kg"}${last.supplier_name ? ` a ${last.supplier_name}` : ""}, el ${dayWords(last.invoice_date, line.invoice_date)}. ${now}`;
}

/** The sum that makes one product's price, with its rate (standards, 4). */
export function CostModal({ draft, onIva, onClose, onSoldBy }: { draft: ResolvedDraft; onIva: (rate: IvaRate) => void; onClose: () => void; onSoldBy?: () => void }) {
  const purchaseCheck = useFeature("purchase_check");
  const { line, pricing } = draft;
  return (
    <Modal
      open
      onClose={onClose}
      title={line.product_name}
      footer={
        <div className="flex sm:justify-end">
          <Button size="lg" onClick={onClose} className="max-sm:w-full">
            Cerrar
          </Button>
        </div>
      }
    >
      <div className="num flex flex-col gap-4">
        <table className="w-full border-collapse">
          <caption className="sr-only">Cómo sale el precio de {line.product_name}, en euros</caption>
          <tbody>
            {terms(draft).map((term) => (
              <tr key={term.label} className={cn("align-baseline", term.result && "border-t border-ink")}>
                <th scope="row" className={cn("relative py-1.5 pr-3 pl-7 text-left", term.result ? "font-bold" : "font-normal")}>
                  <span aria-hidden className={cn("absolute left-1 w-3 text-center", !term.result && "text-ink-muted")}>
                    {term.sign}
                  </span>
                  {term.label}
                  {term.note && <span className="block text-sm leading-4.5 font-normal text-ink-muted">{keepTogether(term.note)}</span>}
                </th>
                <td className={cn("py-1.5 text-right whitespace-nowrap", term.result ? "font-bold" : "font-semibold")}>{term.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lossSentence(pricing) && <p className="font-semibold text-warn-ink">{lossSentence(pricing, draft.unit ? "unidad" : "kilo")}</p>}
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-ink-muted">IVA</p>
          <RateChooser label={`IVA de ${line.product_name}`} selected={pricing.iva} onChoose={onIva} />
        </div>
        {purchaseCheck && <p className="text-ink-muted">{keepTogether(lastSentence(draft))}</p>}
        {line.needs_review && <p className="text-warn-ink">Algo no cuadró al leer esta línea. Compara cajas, {draft.unit ? "unidades" : "kilos"} y coste con la factura.</p>}
        {onSoldBy && (
          <Button size="lg" className="self-start" onClick={onSoldBy}>
            {draft.unit ? "Se vende por peso" : "Se vende por unidades"}
          </Button>
        )}
      </div>
    </Modal>
  );
}
