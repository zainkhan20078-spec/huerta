"use client";

import { useState } from "react";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useTransient } from "@/hooks/useTransient";
import { splitUnits, unitTotal } from "@/lib/closing/unit-count";
import { formatCount, formatInt, UNIT_WORDS } from "@/lib/money";
import { padShown } from "@/lib/pos/pad";
import { UNIT_FIELD_WORDS, type UnitField } from "./UnitCountRow";

/** The most one count may hold. */
const MOST_UNITS = 100_000;

/** Cases and loose units of one product, typed in a dialog: "Qué queda", where no pad stands beside the list. */
export function UnitDialog({ name, perCase, field: first, units, onSave, onClose }: { name: string; perCase: number; field: UnitField; units: number | null; onSave: (units: number) => void; onClose: () => void }) {
  const [typed, setTyped] = useState(() => (units === null ? { cases: "", loose: "" } : splitUnits(units, perCase)));
  const [field, setField] = useState<UnitField>(perCase > 1 ? first : "loose");
  const [reason, say] = useTransient<string>(3_000);
  const total = unitTotal(typed, perCase);
  const action = (
    <Button size="lg" variant="primary" fullWidth disabled={total === null || total > MOST_UNITS} className="num" onClick={() => total !== null && onSave(total)}>
      {total === null ? "Apuntar" : `Apuntar ${formatCount(total, UNIT_WORDS)}`}
    </Button>
  );
  return (
    <Modal open onClose={onClose} title={name} size="lg">
      <div className="mx-auto grid max-w-80 gap-3 sm:max-w-none sm:grid-cols-2 sm:gap-6">
        <div className="flex flex-col gap-3">
          {perCase > 1 && (
            <SegmentedControl
              label="Contar en"
              size="lg"
              value={field}
              onChange={setField}
              options={[
                { value: "cases", label: UNIT_FIELD_WORDS.cases },
                { value: "loose", label: UNIT_FIELD_WORDS.loose },
              ]}
            />
          )}
          <p className="num text-center">
            <span className="cartel text-4xl">{typed[field] === "" ? "–" : padShown(typed[field])}</span> <span className="text-lg text-ink-muted">{field === "cases" ? `cajas de ${formatInt(perCase)}` : "sueltas"}</span>
            <span className="block min-h-6 text-ink-muted">{reason ?? (total === null ? "" : `En total: ${formatCount(total, UNIT_WORDS)}`)}</span>
          </p>
          <div className="mt-auto hidden flex-col gap-3 sm:flex">{action}</div>
        </div>
        <NumberPad kind="units" value={typed[field]} onChange={(text) => setTyped({ ...typed, [field]: text })} max={field === "cases" ? Math.floor(MOST_UNITS / perCase) : MOST_UNITS} corner={{ label: "Nada", onPress: () => onSave(0) }} onRefused={say} />
        <div className="flex flex-col gap-3 sm:hidden">{action}</div>
      </div>
    </Modal>
  );
}
