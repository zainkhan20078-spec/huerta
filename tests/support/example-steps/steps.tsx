"use client";

import { useState } from "react";
import { z } from "zod";
import { closingStep, type ClosingStepProps } from "@/components/pos/closing/closing-step";
import { ActColumn, AmountRow, RowGroup, StepFrame } from "@/components/pos/closing/frame";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { formatEur } from "@/lib/money";
import { useTransient } from "@/hooks/useTransient";
import { padShown, padValue } from "@/lib/pos/pad";
import { useTill } from "@/components/pos/till-context";
import { randomUuid } from "@/lib/pos/device";

/**
 * Small steps to try the frame of "Cerrar tienda" with, in tests only: one in two columns with the number pad, one
 * wide with keys in its rows, and a drawer that is nearly the first again. The product never imports this file.
 */

// -- two columns: a total -----------------------------------------------------

const TotalDraft = z.object({ text: z.string() });
type TotalDraft = z.infer<typeof TotalDraft>;

function TotalStep({ day, draft, saveDraft, correcting, submit, onDone }: ClosingStepProps<TotalDraft>) {
  const corrected = correcting?.event.kind === "scale_sales" && "printed_total" in correcting.event.payload.scales[0] ? String(correcting.event.payload.scales[0].printed_total).replace(".", ",") : "";
  const text = draft?.text ?? corrected;
  const cents = padValue(text, "eur");
  const [reason, say] = useTransient<string>(3_000);
  const save = async () => {
    if (cents === null) return;
    const payload = { day_from: day.day, scales: [{ scale_no: 1, printed_total: cents / 100, was_reset: true }], ...(day.booking ? { replaces: day.booking.id } : {}) };
    await submit({ kind: "scale_sales", payload, label: { title: "Ventas de la balanza", detail: formatEur(cents / 100) } });
    saveDraft(null);
    onDone();
  };
  return (
    <StepFrame
      act={
        <ActColumn
          figure={{ label: "Balanza 1", value: cents === null ? "– €" : formatEur(cents / 100), hint: text.includes("+") ? padShown(text) : undefined }}
          action={{ label: cents === null ? "Apuntar el total" : `Apuntar ${formatEur(cents / 100)}`, waitsFor: reason ?? (cents === null ? "Escribe el total del papel." : null), onPress: () => void save() }}
        >
          <NumberPad kind="eur" plus value={text} onChange={(next) => saveDraft({ text: next })} onRefused={say} />
        </ActColumn>
      }
    >
      <RowGroup>
        <AmountRow label="Balanza 1" hint="Total del día" value={cents === null ? null : formatEur(cents / 100)} empty="sin apuntar" active onActivate={() => undefined} />
      </RowGroup>
    </StepFrame>
  );
}

export const scaleSalesStep = closingStep<TotalDraft>({
  id: "scale_sales",
  draftSchema: TotalDraft,
  unsaved: ({ text }) => (text === "" ? null : "falta apuntar el total"),
  Screen: TotalStep,
});

// -- wide: a count ------------------------------------------------------------

const CountDraft = z.record(z.string(), z.object({ quarters: z.number(), at: z.string() }));
type CountDraft = z.infer<typeof CountDraft>;
const KEYS = [["Nada", 0], ["½", 2], ["1", 4], ["2", 8]] as const;

const itemsOf = (draft: CountDraft) =>
  Object.entries(draft).map(([product_id, { quarters, at }]) => ({ id: randomUuid(), product_id, counted_at: at, grams: quarters * 1500, quarters }));

function CountStep({ day, info, draft, saveDraft, submit, onDone }: ClosingStepProps<CountDraft>) {
  const { products } = useTill();
  const [busy, setBusy] = useState(false);
  const list = day.count_list ?? info.count_candidates;
  const said = (id: string) => draft?.[id]?.quarters ?? day.counted.find((c) => c.product_id === id)?.quarters ?? null;
  const left = list.filter((id) => said(id) === null).length;
  const save = async () => {
    setBusy(true);
    if (draft && Object.keys(draft).length > 0) await submit({ kind: "counts", payload: { context: "closing", list, items: itemsOf(draft) }, label: { title: "Qué queda", detail: `${Object.keys(draft).length} productos` } });
    saveDraft(null);
    onDone();
  };
  return (
    <StepFrame foot={{ quiet: [{ label: "Contar otro", onPress: () => undefined }], action: { label: "Listo", waitsFor: left > 0 ? `Faltan ${left}.` : null, busy, onPress: () => void save() } }}>
      <RowGroup>
        {list.map((id) => (
          <div key={id} className="flex min-h-18 flex-wrap items-center gap-2 px-4 py-1">
            <span className="min-w-40 flex-1 text-lg font-semibold">{products.find((p) => p.id === id)?.name ?? "Producto"}</span>
            {KEYS.map(([label, quarters]) => (
              <button key={label} type="button" aria-pressed={said(id) === quarters} onClick={() => saveDraft({ ...draft, [id]: { quarters, at: new Date().toISOString() } })} className="min-h-16 min-w-16 rounded-key border border-line px-3 text-lg font-semibold shadow-key aria-pressed:bg-ink aria-pressed:text-white">
                {label}
              </button>
            ))}
          </div>
        ))}
      </RowGroup>
    </StepFrame>
  );
}

export const countsStep = closingStep<CountDraft>({
  id: "counts",
  draftSchema: CountDraft,
  unsaved: () => null,
  // What was counted is worth keeping, however many are left.
  flush: (draft, _when, { day, info }) => {
    const items = itemsOf(draft);
    return items.length === 0 ? [] : [{ kind: "counts", payload: { context: "closing", list: day.count_list ?? info.count_candidates, items }, label: { title: "Qué queda", detail: `${items.length} productos` } }];
  },
  Screen: CountStep,
});

// -- the drawer, with one question of its own ---------------------------------

const DrawerDraft = z.object({ text: z.string(), bizum: z.literal("No lo sé").nullable() });
type DrawerDraft = z.infer<typeof DrawerDraft>;

function DrawerStep({ draft, saveDraft, submit, onDone, openStep, day }: ClosingStepProps<DrawerDraft>) {
  const now = draft ?? { text: "", bizum: null };
  const cents = padValue(now.text, "eur");
  const save = async () => {
    if (cents === null) return;
    const at = new Date().toISOString();
    await submit({ kind: "cash_count", payload: { opening_float: 100, card_total: 0, bizum_total: null, float_left: 100, counted: cents / 100, counted_at: at }, label: { title: "Contar el dinero", detail: formatEur(cents / 100) } });
    saveDraft(null);
    onDone();
  };
  return (
    <StepFrame
      act={
        <ActColumn
          figure={{ label: "Dinero contado", value: cents === null ? "– €" : formatEur(cents / 100) }}
          action={{ label: "Guardar y dejar 100,00 €", waitsFor: now.bizum === null ? "Falta: el Bizum" : cents === null ? "Falta: el dinero contado" : null, onPress: () => void save() }}
        >
          <NumberPad kind="eur" plus value={now.text} onChange={(text) => saveDraft({ ...now, text })} />
        </ActColumn>
      }
    >
      <RowGroup>
        <AmountRow label="Dinero al abrir" value={formatEur(100)} />
        <AmountRow label="Cobrado" value={day.booking?.takings == null ? null : formatEur(day.booking.takings)} empty="sin total" onActivate={() => openStep("scale_sales")} />
        <AmountRow label="Bizum" value={now.bizum} active={now.bizum === null} answers={["No lo sé"]} onActivate={() => saveDraft({ ...now, bizum: null })} onAnswer={() => saveDraft({ ...now, bizum: "No lo sé" })} />
        <AmountRow label="Dinero contado" value={cents === null ? null : formatEur(cents / 100)} empty="sin contar" active={now.bizum !== null} onActivate={() => undefined} />
      </RowGroup>
    </StepFrame>
  );
}

export const cashStep = closingStep<DrawerDraft>({
  id: "cash_count",
  draftSchema: DrawerDraft,
  unsaved: ({ text }) => (text === "" ? null : "falta guardar"),
  pastNote: "Cuenta solo si hoy no se ha cobrado ni pagado nada.",
  Screen: DrawerStep,
});
