import { TextField } from "@/components/ui/TextField";

/** "Mínimo por tienda": Compra says when a shop has this many units or fewer. "" = none. */
export function MinimumField({ idPrefix, value, onChange, error, disabled }: { idPrefix: string; value: string; onChange: (next: string) => void; error?: string; disabled?: boolean }) {
  return (
    <TextField
      id={`${idPrefix}-min`}
      label="Mínimo por tienda"
      suffix="uds"
      numeric
      inputMode="numeric"
      placeholder="Sin mínimo"
      disabled={disabled}
      value={value}
      onValueChange={(next) => onChange(next.replace(/\D/g, "").slice(0, 6))}
      error={error}
      hint="Compra avisa cuando una tienda tiene esas o menos."
    />
  );
}
