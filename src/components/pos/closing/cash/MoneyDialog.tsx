"use client";

import { useRef, useState } from "react";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { STORING_ENTRY, useSlow } from "@/hooks/useSlow";
import { useTransient } from "@/hooks/useTransient";
import { closingDayAt, dayIn, shortDay } from "@/lib/closing/closing-day";
import { reasonLabel, REASONS } from "@/lib/closing/cash-words";
import { readTotal } from "@/lib/closing/scale-sales";
import { mergedDay } from "@/lib/closing/merge";
import { cn } from "@/lib/cn";
import { formatEur, toCents } from "@/lib/money";
import { formatTimeMadrid } from "@/lib/time";
import { useTill } from "../../till-context";
import { AskPanel } from "../AskPanel";

/**
 * "Dinero": money taken out of the drawer or put in during the day. It opens from the till and from the count,
 * and leaves the ticket alone. `day`: the evening that is being counted, which may be an earlier one; today if left out. Nothing is deleted: "Quitar" notes that a line is taken back, and both stay.
 */
export function MoneyDialog({ day: evening, onClose, say }: { day?: string; onClose: () => void; say: (line: string) => void }) {
  const { closing, outbox, clock } = useTill();
  const [chosen, setChosen] = useState(0);
  const [text, setText] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, warn] = useTransient<string>(3_000);
  const [failed, setFailed] = useState<string | null>(null);
  const slow = useSlow(busy);
  const saving = useRef(false);

  const today = closingDayAt(clock.now());
  const day = evening ?? today;
  const [of, on] = day === today ? ["de hoy", "hoy"] : [`del ${shortDay(day)}`, `el ${shortDay(day)}`];
  const known = closing === null ? null : mergedDay(closing, day, outbox.entries(), clock.wrongBy());
  const movements = known?.movements ?? (closing === null ? [] : dayIn(closing, day).movements);
  const cancelled = new Set(movements.map((m) => m.cancels));
  const cash = known?.cash;
  const counted = cash !== undefined && cash.status !== "none" ? cash : null;
  const taken = counted && counted.float_left !== null ? toCents(counted.counted) - toCents(counted.float_left) : 0;

  const reason = REASONS[chosen];
  const cents = readTotal(text);
  const ready = cents !== null && cents > 0;

  const store = async (payload: Parameters<typeof outbox.submit>[0]["payload"], detail: string) => {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    setFailed(null);
    try {
      await outbox.submit({ kind: "cash_movement", day, payload, label: { title: "Dinero", detail } } as Parameters<typeof outbox.submit>[0]);
      return true;
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "No se pudo guardar en la tablet.");
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const note = async () => {
    if (!ready) return;
    const line = `${reason.label.toLocaleLowerCase("es")}, ${formatEur(cents / 100)}`;
    if (await store({ direction: reason.direction, reason: reason.reason, amount: cents / 100 } as never, line)) {
      say(`Apuntado: ${line}.`);
      onClose();
    }
  };
  // The evening's envelope is noted by the count itself: asked once, so that it is not taken off twice.
  const press = () => void (reason.reason === "withdrawal" && counted && taken > 0 ? setAsking(true) : note());

  // Closed while it is being stored, the dialog would open empty and it would be noted again.
  const close = () => {
    if (!saving.current) onClose();
  };

  const keys = (direction: "out" | "in") => (
    <div role="group" aria-label={direction === "out" ? "Sale" : "Entra"}>
      <p className="font-semibold text-ink-muted">{direction === "out" ? "Sale" : "Entra"}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {REASONS.map((r, i) =>
          r.direction !== direction ? null : (
            <Button key={i} aria-pressed={i === chosen} className={cn("max-sm:grow", i === chosen && "border-ink! bg-ink! text-white!")} onClick={() => setChosen(i)}>
              {r.label}
            </Button>
          ),
        )}
      </div>
    </div>
  );

  return (
    <Modal open onClose={close} title={day === today ? "Dinero" : `Dinero ${of}`} size="xl">
      <div className="grid gap-4 sm:grid-cols-[1fr_20rem]">
        <div className="flex min-w-0 flex-col gap-3">
          {counted && <p className="font-semibold">El dinero {of} ya está contado. Apunta aquí solo lo que pasó antes. Lo de después, apúntalo {day === today ? "mañana" : "en el día de hoy"}.</p>}
          {keys("out")}
          {keys("in")}
          <p className="text-ink-muted">{reason.line}</p>
          <div>
            <h3 className="font-semibold">Apuntado {on}</h3>
            {movements.length === 0 ? (
              <p className="text-ink-muted">{day === today ? "Hoy no" : `El ${shortDay(day)} no`} se ha sacado ni metido dinero.</p>
            ) : (
              <ul className="divide-y divide-line">
                {movements
                  .filter((m) => m.cancels === null)
                  .map((m) => {
                    const gone = cancelled.has(m.id);
                    return (
                      <li key={m.id} className="flex min-h-16 items-center gap-3">
                        <span className="num w-14 text-ink-muted">{formatTimeMadrid(m.occurred_at)}</span>
                        <span className={cn("min-w-0 flex-1", gone && "text-ink-muted")}>{reasonLabel(m.direction, m.reason)}</span>
                        <span className={cn("num font-semibold", gone && "text-ink-muted line-through")}>
                          {m.direction === "out" ? "−" : "+"}
                          {formatEur(m.amount)}
                        </span>
                        {gone ? (
                          <span className="w-24 text-ink-muted">quitado</span>
                        ) : (
                          <Button className="w-24" disabled={busy} onClick={() => void store({ cancels: m.id } as never, `quitado, ${formatEur(m.amount)}`)}>
                            Quitar
                          </Button>
                        )}
                      </li>
                    );
                  })}
              </ul>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-3 low-pad:gap-2">
          {asking ? (
            <AskPanel
              question={`Los ${formatEur(taken / 100)} que se sacaron al contar ya están apuntados. ¿Es otro dinero, de antes?`}
              answers={[
                { label: "Sí, de antes", onPress: () => void note() },
                { label: "No, es ese", onPress: onClose },
              ]}
            />
          ) : (
            <>
              {/* Side by side: at 600 px of height the key under the pad must be seen whole. */}
              <div className="flex items-baseline justify-between gap-3">
                <p role="status" className="min-w-0 font-semibold text-ink-muted">
                  {failed ?? (slow ? STORING_ENTRY : null) ?? refused ?? (ready ? null : "Escribe cuánto es.")}
                </p>
                <p className="num cartel text-4xl whitespace-nowrap low-pad:text-3xl">{ready ? formatEur(cents / 100) : "– €"}</p>
              </div>
              <NumberPad kind="eur" plus value={text} onChange={setText} max={1_000_000} onEnter={press} onRefused={warn} />
              <Button variant="primary" size="xl" fullWidth className="low-pad:min-h-16" disabled={!ready} loading={busy} onClick={press}>
                {ready ? `Apuntar ${formatEur(cents / 100)}` : "Apuntar"}
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
