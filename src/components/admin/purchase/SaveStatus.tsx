"use client";

import { CloudOff } from "lucide-react";
import { usePathname } from "next/navigation";
import { Button, buttonClass } from "@/components/ui/Button";
import { StatusPill } from "@/components/ui/StatusPill";
import { loginHref } from "@/lib/auth/login-href";
import { formatCount } from "@/lib/money";
import { savedSentence } from "@/lib/purchase/order-words";
import type { Ordered } from "./useOrder";

const CHANGES = { one: "cambio", other: "cambios" } as const;

/** What became of what he wrote. Never a spinner over the list. */
export function SaveStatus({ ordered }: { ordered: Ordered }) {
  const path = usePathname();
  const { save, pending, waiting, arrived, view } = ordered;
  const changes = formatCount(pending, CHANGES);
  if (pending > 0 && save.kind === "offline") {
    return (
      <StatusPill tone="warn" icon={<CloudOff aria-hidden />} className="self-start">
        Sin conexión: {changes} por enviar
      </StatusPill>
    );
  }
  if (pending > 0 && save.kind === "session") {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3">
        <p className="font-semibold text-warn-ink">
          Sesión caducada. Tus {changes} están en este móvil.
        </p>
        <a href={loginHref(path)} className={buttonClass({ variant: "secondary", size: "lg" })}>
          Introducir PIN
        </a>
      </div>
    );
  }
  if (save.kind === "refused") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3">
        <p className="font-semibold text-warn-ink">
          {pending > 0 ? `No se ha podido guardar ${waiting.length === 1 ? waiting[0] : `tus ${changes}`}. ${waiting.length === 1 ? "Tu cantidad sigue aquí." : "Siguen aquí."}` : save.message}
        </p>
        {pending > 0 && (
          <Button size="lg" onClick={ordered.send}>
            Reintentar
          </Button>
        )}
      </div>
    );
  }
  const saved = pending > 0 || save.kind === "saving" ? "Guardando" : savedSentence(view.order?.updatedAt ?? null);
  return (
    <div className="num text-sm text-ink-muted" role="status" aria-live="polite">
      {arrived && (
        <p className="text-ink">
          {arrived.sent > 0 && `Este móvil tenía ${formatCount(arrived.sent, CHANGES)} sin enviar: ya ${arrived.sent === 1 ? "está" : "están"} en el pedido. `}
          {arrived.beaten > 0 && `${arrived.beaten === 1 ? "1 cambio viejo no se ha puesto" : `${arrived.beaten} cambios viejos no se han puesto`}: hay algo escrito después.`}
        </p>
      )}
      {saved}
    </div>
  );
}
