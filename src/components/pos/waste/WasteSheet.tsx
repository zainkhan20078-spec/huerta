"use client";

import { useEffect, useRef, useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { AskPanel, type AskAnswer } from "@/components/pos/closing/AskPanel";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { useTill } from "@/components/pos/till-context";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { STORING_ENTRY, useSlow } from "@/hooks/useSlow";
import { useTransient } from "@/hooks/useTransient";
import type { WasteTarget } from "@/hooks/useSpoilageMode";
import { soldByUnit } from "@/lib/pos/unit-stock";
import { UnitWasteSheet } from "./UnitWasteSheet";
import { WasteList } from "./WasteList";
import { playAddChime, playErrorTone } from "@/lib/audio/chime";
import type { TillEventPayload } from "@/lib/closing/events";
import { QUESTION_WORDS, type AskWords, type Choice } from "@/lib/closing/question-words";
import { mergedDay, isSaved } from "@/lib/closing/merge";
import { asksAboutWaste } from "@/lib/closing/questions";
import { wasteLines, wasteOfDay } from "@/lib/closing/waste";
import { formatInt, formatKg, formatStockKg } from "@/lib/money";
import { OutboxError } from "@/lib/offline/outbox";
import { padShown } from "@/lib/pos/pad";
import { cratePartsOf, NOTHING_TYPED, wasteText, weightOf, type WasteAmount } from "@/lib/pos/waste-entry";
import { checkScaleWeight } from "@/lib/pos/weighing";

/** So long a key that has just appeared hears nothing: the second tap of a double tap was meant for what was there before. */
const DEAF_MS = 400;
const REASON_MS = 3_000;

export interface WasteSheetProps {
  target: WasteTarget;
  /** The simulator counts only with its switch on. */
  simulator: boolean;
  onClose: () => void;
  /** It is on the tablet. `text`: "½ caja (9,000 kg) de Plátano de Canarias"; `held`: it can still be taken back. */
  onStored: (id: string, text: string, held: boolean) => void;
}

function correctedAmount({ correcting }: WasteTarget): WasteAmount {
  if (correcting?.event.kind !== "waste") return NOTHING_TYPED;
  const { grams } = correcting.event.payload;
  return grams === undefined ? NOTHING_TYPED : { from: "typed", text: String(grams / 1000).replace(".", ",") };
}

/** "¿Seguro?" in the pad's place. */
export function SureQuestion({ words, onSure, onChange }: { words: AskWords; onSure: (payload: TillEventPayload<"waste">) => void; onChange: () => void }) {
  const answer = (choice: Choice): AskAnswer => ({
    label: choice.label,
    onPress: () => ("payload" in choice ? onSure(choice.payload as TillEventPayload<"waste">) : onChange()),
  });
  return <AskPanel question={words.question} text={words.text} answers={[answer(words.answers[0]), answer(words.answers[1])]} english={words.english} />;
}

/** The sheet of what is thrown away: whole units for packaged goods, otherwise a weight. */
export function WasteSheet(props: WasteSheetProps) {
  return soldByUnit(props.target.product) ? <UnitWasteSheet {...props} /> : <WeighedWasteSheet {...props} />;
}

/**
 * What is thrown away of one product: weighed, typed, or a part of a crate; the last one stands. The green key
 * says what will be written. Something odd is asked about in the pad's place. It opens at once and works the
 * same without a scale and without a network: the entry is stored on the tablet and held ten seconds.
 */
function WeighedWasteSheet({ target, simulator, onClose, onStored }: WasteSheetProps) {
  const { product, id, correcting } = target;
  const { outbox, closing, clock, rowOf, scale, products } = useTill();
  // What its crates usually weigh, as the server reckons: the last delivery's own average would make ½ caja "8,991 kg".
  const crateGrams = product.default_crate_weight_grams;
  const parts = cratePartsOf(crateGrams);

  const [amount, setAmount] = useState<WasteAmount>(() => {
    if (correcting) return correctedAmount(target);
    const now = checkScaleWeight(scale.getSnapshot(), { simulator });
    return now.ok ? { from: "scale", grams: now.grams } : NOTHING_TYPED;
  });
  const [asking, setAsking] = useState(false);
  /** Today's entries of the shop, in the pad's place. */
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [unsteady, setUnsteady] = useState(false);
  const [reason, say, clearReason] = useTransient<string>(REASON_MS);
  /** Somebody has entered something, or a weight was taken: the scale changes nothing any more. */
  const settled = useRef(correcting !== undefined || amount.from === "scale");
  const openedAt = useRef(Number.POSITIVE_INFINITY);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const slow = useSlow(busy);
  /** What could not be stored, with its answer: "Probar otra vez" asks nothing again. */
  const unsaved = useRef<TillEventPayload<"waste"> | null>(null);

  useEffect(() => {
    openedAt.current = performance.now();
  }, [asking, failed, reading]);

  // No weight when the product was tapped: the first steady one that comes is taken, once.
  useEffect(() => {
    const look = () => {
      if (settled.current) return;
      const now = checkScaleWeight(scale.getSnapshot(), { simulator });
      setUnsteady(!now.ok && now.problem === "unstable");
      if (!now.ok) return;
      settled.current = true;
      setAmount({ from: "scale", grams: now.grams });
    };
    look();
    return scale.subscribe(look);
  }, [scale, simulator]);

  const enter = (next: WasteAmount) => {
    settled.current = true;
    setUnsteady(false);
    clearReason();
    setAmount(next);
  };

  const weight = weightOf(amount, parts);
  const said = weight.ok ? wasteText(amount, weight.grams) : "";
  const text = `${said} de ${product.name}`;

  const store = async (payload: TillEventPayload<"waste">) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    unsaved.current = payload;
    const label = { title: "Merma", detail: `${product.name}, ${said}` };
    try {
      if (correcting) await outbox.revise(id, payload, label);
      else await outbox.submit({ kind: "waste", id, payload, label, hold: true });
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

  const payload: TillEventPayload<"waste"> | null = weight.ok ? { product_id: product.id, grams: weight.grams, entry: amount.from } : null;
  const save = (at: number) => {
    if (payload === null || weight.ok === false || at - openedAt.current < DEAF_MS) return;
    if (asksAboutWaste(weight.grams, amount.from, { row: rowOf(product.id), caseSize: product.default_crate_weight_grams })) setAsking(true);
    else void store(payload);
  };

  const words = asking && payload ? (QUESTION_WORDS.over_stock?.({ product: product.name }, { kind: "waste", payload }, closing) ?? null) : null;

  const own = outbox.entries("waste");
  const day = clock.day();
  const today = wasteOfDay(closing, own.filter(isSaved), day);
  const lines = wasteLines(closing ? mergedDay(closing, day, own, clock.wrongBy()).waste : today.notes, own).filter((l) => l.id !== id);
  const before = lines.filter((l) => l.product_id === product.id).reduce((sum, l) => sum + (l.grams ?? 0), 0);
  const close = () => {
    // The second tap on the tile lands beside the sheet.
    // Nor while it is being stored: opened again, the sheet would note it a second time.
    if (performance.now() - openedAt.current >= DEAF_MS && !saving.current) onClose();
  };

  return (
    <Modal open onClose={close} title={`Se tira: ${product.name}`}>
      <div className="flex flex-col gap-3 [@media(height<45rem)]:gap-2">
        {(lines.length > 0 || parts.length > 0) && (
          <p className="num -mt-2 flex flex-wrap items-center justify-between gap-x-4 text-ink-muted [@media(height<45rem)]:-mt-3 [@media(height<45rem)]:-mb-1 [@media(height<45rem)]:text-sm [@media(height<45rem)]:leading-4">
            {!reading && before > 0 && <span>Hoy ya apuntado{today.known ? "" : " en esta tablet"}: {formatKg(before)}</span>}
            {/* As high as a line of words, and as wide to the thumb as any key. */}
            {lines.length > 0 && failed === null && words === null && (
              <button type="button" aria-expanded={reading} onClick={() => setReading((now) => !now)} className="-my-3.5 min-h-12 font-semibold text-ink underline underline-offset-4">
                {reading ? "Volver a las teclas" : `Ver lo de hoy (${formatInt(lines.length)})`}
              </button>
            )}
            {!reading && parts.length > 0 && <span className="ml-auto">1 caja, unos {formatStockKg(crateGrams)}</span>}
          </p>
        )}
        {reading && <WasteList lines={lines} nameOf={(of) => products.find((p) => p.id === of)?.name ?? "Producto"} actor="staff" all />}
        {!reading && <div className="flex min-h-10 items-center justify-between gap-4">
          <p className="num cartel shrink-0 text-readout whitespace-nowrap max-sm:text-4xl [@media(height<45rem)]:text-4xl">
            {amount.from === "typed" ? padShown(amount.text) || "–" : said.replace(/ (kg|\(.*)$/, "")}
            {amount.from !== "crates" && " kg"}
          </p>
          <p role="status" className="num text-right text-base leading-tight text-ink-muted">
            {reason ? (
              <span className="font-semibold text-alert-ink">{reason}</span>
            ) : amount.from === "scale" ? (
              "De la balanza"
            ) : unsteady ? (
              "Esperando peso estable"
            ) : (
              weight.ok && (amount.from === "crates" ? `= ${formatKg(weight.grams)}` : `= ${formatInt(weight.grams)} g`)
            )}
          </p>
        </div>}
        {reading ? null : failed !== null ? (
          <>
            <Notice tone="error">{failed}</Notice>
            <div className="grid grid-cols-2 gap-3">
              <Button size="lg" onClick={() => setFailed(null)}>
                Cambiar
              </Button>
              <Button size="lg" onClick={() => unsaved.current && void store(unsaved.current)}>
                Probar otra vez
              </Button>
            </div>
          </>
        ) : words !== null ? (
          <SureQuestion words={words} onSure={(sure) => void store(sure)} onChange={() => setAsking(false)} />
        ) : (
          <>
            <InEnglish className="-mt-1 [@media(height<45rem)]:hidden">Type the kilos, or tap a part of a crate.</InEnglish>
            <NumberPad
              kind="kg"
              value={amount.from === "typed" ? amount.text : ""}
              onChange={(typed) => enter({ from: "typed", text: typed })}
              side={parts.length === 0 ? undefined : parts.map((p) => ({ label: p.label, spoken: p.spoken, onPress: () => enter({ from: "crates", quarters: p.quarters }) }))}
              onRefused={say}
              onEnter={() => save(performance.now())}
            />
            {!weight.ok && weight.problem === "too-much" && weight.instead !== null ? (
              <div className="flex min-h-18 items-center justify-between gap-3">
                <p className="num font-semibold text-alert-ink">Como mucho 100 kg de una vez. ¿Son {formatKg(weight.instead)}?</p>
                <Button size="lg" className="num shrink-0" onClick={() => enter({ from: "typed", text: formatKg(weight.instead ?? 0).replace(/ kg$/, "") })}>
                  Usar {formatKg(weight.instead)}
                </Button>
              </div>
            ) : (
              <Button variant="primary" size="lg" fullWidth loading={busy} disabled={!weight.ok} className="num min-h-18" onClick={(event) => save(event.timeStamp)}>
                {weight.ok ? (
                  <span className="flex flex-col leading-tight">
                    <span>Apuntar {said}</span>
                    <span className="hyphens-auto">de {product.name}</span>
                  </span>
                ) : weight.problem === "too-much" ? (
                  "Como mucho 100 kg de una vez."
                ) : parts.length === 0 ? (
                  "Escribe los kilos."
                ) : (
                  "Escribe los kilos o toca una parte de caja."
                )}
              </Button>
            )}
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
