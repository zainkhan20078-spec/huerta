"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import type { WasteLine } from "@/lib/closing/waste";
import { formatCount, formatInt, formatKg } from "@/lib/money";
import { formatTimeMadrid } from "@/lib/time";

/** As many as stand there before the others are asked for. */
const SHOWN = 4;

/** What this shop has thrown away today, newest first, and who can take an entry back. `all`: none is folded away. */
export function WasteList({ lines, nameOf, actor, all = false }: { lines: readonly WasteLine[]; nameOf: (productId: string) => string; actor: "staff" | "owner"; all?: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = all || open ? lines : lines.slice(0, SHOWN);
  return (
    <div className="flex flex-col gap-1">
      <ul aria-label="Apuntado hoy" className="num">
        {shown.map((line) => (
          <li key={line.id} className="flex items-baseline gap-3 py-0.5">
            <span className="text-ink-muted">{formatTimeMadrid(line.at)}</span>
            <span className="min-w-0 flex-1">
              {nameOf(line.product_id)}
              {line.waiting && <span className="text-ink-muted"> · por enviar</span>}
            </span>
            <span className="font-semibold whitespace-nowrap">{line.units !== null ? formatCount(line.units, { one: "unidad", other: "unidades" }) : formatKg(line.grams ?? 0)}</span>
          </li>
        ))}
      </ul>
      {shown.length < lines.length && (
        <Button className="self-start" onClick={() => setOpen(true)}>
          Ver los {formatInt(lines.length)}
        </Button>
      )}
      {actor === "staff" && <p className="text-sm text-ink-muted">¿Algo mal apuntado? Díselo al encargado: él lo puede quitar. Tú puedes deshacerlo en los 10 primeros segundos.</p>}
    </div>
  );
}
