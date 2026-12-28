"use client";

import { ArrowRight, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { TextField } from "@/components/ui/TextField";
import type { Product } from "@/lib/contracts";
import { parseTypedWeight } from "@/lib/pos/weighing";

/**
 * The weight of a merma typed in kilos, for a tablet with no live scale (for example when the
 * shop weighs on its own till scales). Selling never offers this: it needs a scale reading.
 */
export function TypedWeightModal({ product, onClose, onConfirm }: { product: Product; onClose: () => void; onConfirm: (grams: number) => void }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const weight = parseTypedWeight(value);
    if (weight.ok) onConfirm(weight.grams);
    else setError(weight.message);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Peso de ${product.name}`}
      footer={
        <div className="grid grid-cols-[auto_1fr] gap-3">
          <Button size="lg" icon={<X className="size-6" aria-hidden />} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="typed-weight-form" size="lg" variant="primary" icon={<ArrowRight className="size-6" aria-hidden />}>
            Continuar
          </Button>
        </div>
      }
    >
      <form id="typed-weight-form" noValidate onSubmit={submit} className="flex flex-col gap-3">
        <p className="text-ink-muted">No hay balanza conectada: escribe lo que has pesado.</p>
        <TextField
          id="typed-weight"
          label="Peso en kilos"
          suffix="kg"
          size="lg"
          numeric
          inputMode="decimal"
          enterKeyHint="done"
          placeholder="0,000"
          autoFocus
          value={value}
          onValueChange={(raw) => {
            setValue(raw);
            setError(undefined);
          }}
          error={error}
          hint="Por ejemplo 0,350. Máximo 100 kg."
        />
      </form>
    </Modal>
  );
}
