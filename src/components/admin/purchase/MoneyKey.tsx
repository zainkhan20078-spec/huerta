"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { TextField } from "@/components/ui/TextField";
import { keepTogether } from "@/lib/admin/figures";
import { cn } from "@/lib/cn";
import { BUDGET_REFUSED, moneyWords, parseBudget } from "@/lib/purchase/money";
import type { OrderState } from "@/lib/purchase/types";
import { shortDate } from "@/lib/purchase/words";

/** What the order costs against the budget: one key, which opens the budget. `quiet`: on a phone, where it is one line. */
export function MoneyKey({ order, onBudget, className }: { order: OrderState; onBudget: (value: number | null) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const words = moneyWords(order.total, order.budget.amount);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("num flex min-h-16 flex-col items-start justify-center rounded-key border border-line bg-surface px-4 py-1 text-left shadow-key active:bg-canvas", className)}
      >
        <span className="text-lg font-bold">{keepTogether(words.main)}</span>
        {words.note !== null && <span className={cn("text-sm font-semibold", words.over ? "text-warn-ink" : "text-ink-muted")}>{keepTogether(words.note)}</span>}
        {words.offer && <span className="text-sm font-semibold underline underline-offset-4">Poner presupuesto</span>}
      </button>
      {open && <BudgetModal order={order} onBudget={onBudget} onClose={() => setOpen(false)} />}
    </>
  );
}

function BudgetModal({ order, onBudget, onClose }: { order: OrderState; onBudget: (value: number | null) => void; onClose: () => void }) {
  const { amount, from, day } = order.budget;
  const [text, setText] = useState(amount === null ? "" : amount.toFixed(2).replace(".", ","));
  const [error, setError] = useState<string | null>(null);
  const done = (value: number | null) => {
    onBudget(value);
    onClose();
  };
  const save = () => {
    const value = parseBudget(text);
    if (value === null) setError(BUDGET_REFUSED);
    else done(value);
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Presupuesto de este pedido"
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          {amount !== null && (
            <Button size="lg" onClick={() => done(null)}>
              Quitar
            </Button>
          )}
          <Button size="lg" variant="primary" onClick={save}>
            Guardar presupuesto
          </Button>
        </div>
      }
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="flex flex-col gap-2"
      >
        <TextField
          id="budget"
          label="Presupuesto"
          value={text}
          onValueChange={(v) => {
            setText(v);
            setError(null);
          }}
          suffix="€"
          numeric
          size="lg"
          inputMode="decimal"
          autoComplete="off"
          error={error ?? undefined}
        />
        {from === "last" && amount !== null && <p className="text-sm text-ink-muted">El de tu último pedido{day ? `, del ${shortDate(day)}` : ""}.</p>}
        {from === "none" && <p className="text-sm text-ink-muted">Este pedido va sin presupuesto.</p>}
      </form>
    </Modal>
  );
}
