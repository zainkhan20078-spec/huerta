"use client";

import { useEffect, useRef, useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";

import { useTill } from "@/components/pos/till-context";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { STORING_ENTRY, useSlow } from "@/hooks/useSlow";
import { playAddChime, playErrorTone } from "@/lib/audio/chime";
import type { TillEventPayload } from "@/lib/closing/events";
import { mergedDay, isSaved } from "@/lib/closing/merge";
import { QUESTION_WORDS } from "@/lib/closing/question-words";
import { asksAboutWaste } from "@/lib/closing/questions";
import { wasteLines, wasteOfDay } from "@/lib/closing/waste";
import { formatCount, formatInt, UNIT_WORDS } from "@/lib/money";
import { OutboxError } from "@/lib/offline/outbox";
import { unitWasteText } from "@/lib/pos/waste-entry";
import { SureQuestion, type WasteSheetProps } from "./WasteSheet";
import { WasteList } from "./WasteList";

/** As WasteSheet's. */
const DEAF_MS = 400;
/** The most units one entry holds (UnitsSchema). */
const MOST = 1000;

/**
 * What is thrown away of a product sold by unit: whole units, from one. No kilos, no parts of a crate, nothing from the scale.
 * Otherwise the weighed sheet: the green key says what will be written, and something odd is asked about in its place.
 */
export function UnitWasteSheet({ target, onClose, onStored }: WasteSheetProps) {
  const { product, id, correcting } = target;
  const { outbox, closing, clock, rowOf, products } = useTill();
  const perCase = product.units_per_case ?? 1;
  const [units, setUnits] = useState(() => (correcting?.event.kind === "waste" ? (correcting.event.payload.units ?? 1) : 1));
  const [asking, setAsking] = useState(false);
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const openedAt = useRef(Number.POSITIVE_INFINITY);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const slow = useSlow(busy);

  useEffect(() => {
    openedAt.current = performance.now();
  }, [asking, failed, reading]);

  const said = unitWasteText(units, perCase);
  const text = `${said} de ${product.name}`;
  const payload: TillEventPayload<"waste"> = { product_id: product.id, units, entry: "units" };

  const store = async (sent: TillEventPayload<"waste">) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    const label = { title: "Merma", detail: `${product.name}, ${said}` };
    try {
      if (correcting) await outbox.revise(id, sent, label);
      else await outbox.submit({ kind: "waste", id, payload: sent, label, hold: true });
    } catch (err) {
      playErrorTone();
      setAsking(false);
      setFailed(err instanceof OutboxError ? err.message : new OutboxError("STORAGE").message);
      return;
    } finally {
      saving.current = false;
      setBusy(false);
    }
    playAddChime();
    onStored(id, text, correcting === undefined);
  };

  const save = (at: number) => {
    if (at - openedAt.current < DEAF_MS) return;
    if (asksAboutWaste(units, "units", { row: rowOf(product.id), caseSize: perCase })) setAsking(true);
    else void store(payload);
  };

  const words = asking ? (QUESTION_WORDS.over_stock?.({ product: product.name }, { kind: "waste", payload }, closing) ?? null) : null;

  const own = outbox.entries("waste");
  const day = clock.day();
  const today = wasteOfDay(closing, own.filter(isSaved), day);
  const lines = wasteLines(closing ? mergedDay(closing, day, own, clock.wrongBy()).waste : today.notes, own).filter((l) => l.id !== id);
  const before = lines.filter((l) => l.product_id === product.id).reduce((sum, l) => sum + (l.units ?? 0), 0);
  const close = () => {
    // Nor while it is being stored: opened again, the sheet would note it a second time.
    if (performance.now() - openedAt.current >= DEAF_MS && !saving.current) onClose();
  };

  return (
    <Modal open onClose={close} title={`Se tira: ${product.name}`}>
      <div className="flex flex-col gap-3">
        {lines.length > 0 && (
          <p className="num -mt-2 flex flex-wrap items-center justify-between gap-x-4 text-ink-muted">
            {!reading && before > 0 && (
              <span>
                Hoy ya apuntado{today.known ? "" : " en esta tablet"}: {formatCount(before, UNIT_WORDS)}
              </span>
            )}
            {failed === null && words === null && (
              <button type="button" aria-expanded={reading} onClick={() => setReading((now) => !now)} className="-my-3.5 min-h-12 font-semibold text-ink underline underline-offset-4">
                {reading ? "Volver a la cantidad" : `Ver lo de hoy (${formatInt(lines.length)})`}
              </button>
            )}
          </p>
        )}
        {reading ? (
          <WasteList lines={lines} nameOf={(of) => products.find((p) => p.id === of)?.name ?? "Producto"} actor="staff" all />
        ) : failed !== null ? (
          <>
            <Notice tone="error">{failed}</Notice>
            <div className="grid grid-cols-2 gap-3">
              <Button size="lg" onClick={() => setFailed(null)}>
                Cambiar
              </Button>
              <Button size="lg" onClick={() => void store(payload)}>
                Probar otra vez
              </Button>
            </div>
          </>
        ) : words !== null ? (
          <SureQuestion words={words} onSure={(sure) => void store(sure)} onChange={() => setAsking(false)} />
        ) : (
          <>
            <InEnglish>How many units are thrown away?</InEnglish>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <NumberStepper value={units} onChange={setUnits} min={1} max={MOST} label="Unidades que se tiran" unit={UNIT_WORDS} size="lg" />
              {perCase > 1 && (
                <Button size="lg" className="num" onClick={() => setUnits(perCase)}>
                  1 caja de {formatInt(perCase)}
                </Button>
              )}
            </div>
            <Button variant="primary" size="lg" fullWidth loading={busy} className="num min-h-18" onClick={(event) => save(event.timeStamp)}>
              <span className="flex flex-col leading-tight">
                <span>Apuntar {said}</span>
                <span className="hyphens-auto">de {product.name}</span>
              </span>
            </Button>
          </>
        )}
        {slow && (
          <p role="status" className="font-semibold text-warn-ink">
            {STORING_ENTRY}
          </p>
        )}
      </div>
    </Modal>
  );
}
