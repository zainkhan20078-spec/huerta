"use client";

import { useState } from "react";
import { setDraftSoldBy } from "@/app/admin/unloading/actions";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { TextField } from "@/components/ui/TextField";
import { useMutation } from "@/hooks/useMutation";
import type { DraftLineDto } from "@/lib/admin/types";
import { CATEGORY_BRACKETS, type DraftSoldByInput } from "@/lib/contracts";
import { categoryLabel } from "@/lib/day-close/ledger";
import { kgToGrams, parseDecimalInput } from "@/lib/money";
import { UNLOADING_SIGN_IN } from "./sign-in";

type Category = (typeof CATEGORY_BRACKETS)[number];

/** A line read the wrong way: "Se vende por peso" or "Se vende por unidades". The money of the line stays. */
export function SoldByModal({ line, onClose, onDone }: { line: DraftLineDto; onClose: () => void; onDone: (message: string) => void }) {
  const toWeight = line.unit !== undefined;
  const [text, setText] = useState("");
  const [category, setCategory] = useState<Category>("Otros");
  const [error, setError] = useState<string>();
  const change = useMutation(setDraftSoldBy);
  const title = toWeight ? "Se vende por peso" : "Se vende por unidades";

  const save = async () => {
    const value = parseDecimalInput(text);
    let input: DraftSoldByInput;
    if (toWeight) {
      const grams = value === null ? 0 : kgToGrams(value);
      if (!(grams >= 1)) return setError("Introduce el peso total en kg.");
      input = { sold_by: "weight", invoice_line_id: line.invoice_line_id, total_weight_grams: grams, category_bracket: category };
    } else {
      if (text.trim() !== "" && (value === null || !Number.isInteger(value) || value < 1)) return setError("Unidades enteras.");
      input = { sold_by: "unit", invoice_line_id: line.invoice_line_id, units_per_case: value === null ? null : value };
    }
    setError(undefined);
    const outcome = await change.run(input);
    if (outcome.ok) onDone(`${line.product_name}: ${title.toLowerCase()}`);
  };

  return (
    <Modal
      open
      size="lg"
      dismissible={!change.pending}
      onClose={onClose}
      title={line.product_name}
      footer={
        <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
          <Button size="lg" disabled={change.pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" size="lg" loading={change.pending} onClick={() => void save()}>
            {title}
          </Button>
        </div>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden />
        {change.error && <ErrorNotice title="No se ha cambiado" error={change.error} signInHref={UNLOADING_SIGN_IN} />}
        <p>La línea pagada no cambia: el coste y el precio se vuelven a calcular.</p>
        {toWeight ? (
          <>
            <TextField id="sold-weight" label="Peso total" suffix="kg" numeric inputMode="decimal" value={text} onValueChange={setText} error={error} />
            <SegmentedControl<Category> label="Categoría" fullWidth value={category} onChange={setCategory} options={CATEGORY_BRACKETS.map((c) => ({ value: c, label: categoryLabel(c) }))} className="max-sm:flex-wrap" />
          </>
        ) : (
          <TextField id="sold-case" label="Unidades por caja" suffix="uds" numeric inputMode="numeric" value={text} onValueChange={setText} error={error} hint="Si lo dejas vacío, se pregunta en la línea." />
        )}
      </form>
    </Modal>
  );
}
