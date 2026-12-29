"use client";

import { useState } from "react";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useTransient } from "@/hooks/useTransient";
import { gramsOfQuarters } from "@/lib/closing/count-draft";
import { padShown, padValue } from "@/lib/pos/pad";
import { quartersText } from "@/lib/stock";
import { formatKg } from "./words";

export interface MoreDialogProps {
  name: string;
  /** null: no crate to count in, only kilos. */
  crate: number | null;
  onSave: (grams: number, quarters: number | null) => void;
  /** "Dejar sin contar": only for an answer that has not left the tablet. */
  onClear?: () => void;
  onClose: () => void;
}

/** More than two crates, or a weighed figure. */
export function MoreDialog({ name, crate, onSave, onClear, onClose }: MoreDialogProps) {
  const [kind, setKind] = useState<"crates" | "kg">(crate === null ? "kg" : "crates");
  const [text, setText] = useState("");
  const [reason, say] = useTransient<string>(3_000);
  const value = padValue(text, kind);
  const grams = value === null ? null : kind === "kg" || crate === null ? value : gramsOfQuarters(value, crate);
  const amount = value === null ? null : kind === "kg" ? formatKg(value) : quartersText(value);
  const actions = (
    <>
      <Button
        size="lg"
        variant="primary"
        fullWidth
        disabled={grams === null}
        onClick={() => {
          if (grams !== null) onSave(grams, kind === "crates" ? value : null);
        }}
        className="num"
      >
        {amount === null ? "Apuntar" : `Apuntar ${amount}`}
      </Button>
      {onClear && (
        <Button size="lg" fullWidth onClick={onClear}>
          Dejar sin contar
        </Button>
      )}
    </>
  );
  return (
    <Modal open onClose={onClose} title={name} size="lg">
      {/* Side by side from a tablet's width, with the keys that save beside the pad: all in view at 1024x600. */}
      <div className="mx-auto grid max-w-80 gap-3 sm:max-w-none sm:grid-cols-2 sm:gap-6">
        <div className="flex flex-col gap-3">
          {crate === null ? (
            <p>No sabemos cuánto pesa la caja: cuenta en kilos.</p>
          ) : (
            <SegmentedControl
              label="Contar en"
              size="lg"
              value={kind}
              onChange={(next) => {
                setKind(next);
                setText("");
              }}
              options={[
                { value: "crates", label: "Cajas" },
                { value: "kg", label: "Kilos" },
              ]}
            />
          )}
          <p className="num text-center">
            <span className="cartel text-4xl">{text === "" ? "–" : padShown(text)}</span> <span className="text-lg text-ink-muted">{kind === "kg" ? "kg" : value !== null && value <= 4 ? "caja" : "cajas"}</span>
            {/* The line is there before the first key, so that nothing moves under the finger. */}
            <span className="block min-h-6 text-ink-muted">{reason ?? (kind === "crates" && grams !== null ? `unos ${formatKg(grams, true)}` : "")}</span>
          </p>
          <div className="mt-auto hidden flex-col gap-3 sm:flex">{actions}</div>
        </div>
        <NumberPad kind={kind} value={text} onChange={setText} corner={kind === "crates" ? "plus" : undefined} onRefused={say} />
        <div className="flex flex-col gap-3 sm:hidden">{actions}</div>
      </div>
    </Modal>
  );
}
