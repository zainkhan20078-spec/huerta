"use client";

import { useEffect, useState } from "react";
import { countScaleProducts } from "@/app/admin/cierre/productos/actions";
import { InEnglish } from "@/components/demo/InEnglish";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { Button } from "@/components/ui/Button";
import { useTransient } from "@/hooks/useTransient";
import { closingDayAt, shortDay } from "@/lib/closing/closing-day";
import { isSaved } from "@/lib/closing/merge";
import { QUESTION_WORDS, type AskWords } from "@/lib/closing/question-words";
import { takingsOf } from "@/lib/closing/questions";
import {
  edited,
  emptyDraft,
  missingWords,
  nextStep,
  readTotal,
  ScaleDraftSchema,
  scaleEntry,
  scaleFacts,
  scaleRows,
  withOwnTotals,
  type ScaleDraft,
  type ScaleInfo,
  type ScaleSales,
} from "@/lib/closing/scale-sales";
import { dayOf, padText, productsAtStake, scaleName, UNUSED } from "@/lib/closing/scale-words";
import type { ClosingDay, ClosingInfo } from "@/lib/closing/types";
import { draftKey, getBrowserDrafts } from "@/lib/offline/drafts";
import { formatEur } from "@/lib/money";
import { padShown } from "@/lib/pos/pad";
import { formatTimeMadrid } from "@/lib/time";
import { useTill } from "../../till-context";
import { AskPanel } from "../AskPanel";
import { ChoiceKeys } from "../choice-keys";
import { closingStep, type ClosingStepProps, type StepContext, type StepEntry } from "../closing-step";
import { ActColumn, AmountRow, RowGroup, StepFrame } from "../frame";

const TITLE = "Ventas de la balanza";
const HELP =
  "Saca el papel «Gran total» y baja hasta el final, a «Totales modo de pago». Suma todas sus líneas con +. El número de arriba, debajo de «Gran total», no: todavía no lleva todos los descuentos. Si ya has borrado y tienes el papel, también vale. La primera noche, comprueba con el papel que es este número.";
const ON_PAPER = "Apúntalo en papel antes de borrar la balanza.";

const entryOf = (payload: ScaleSales, takings: number | null): StepEntry => ({
  kind: "scale_sales",
  payload,
  label: { title: TITLE, detail: takings === null ? "apuntado" : formatEur(takings) },
});

/** The last poll with the day as this tablet has it. */
const withDay = (info: ClosingInfo, day: ClosingDay): ScaleInfo => ({ ...info, days: info.days.map((d) => (d.day === day.day ? day : d)) as ClosingInfo["days"] });

/** "Terminar" before the last answer: the total is never lost for a missing "Sí". It goes as not cleared. */
function finished(draft: ScaleDraft, { info, day }: StepContext): StepEntry[] {
  if (!draft.confirmed) return [];
  const known = withDay(info, day);
  const next = nextStep(draft, known, day.day);
  if (next.kind !== "ask" || (next.ask.id !== "cleared" && next.ask.id !== "which_not_cleared")) return [];
  const payload = scaleEntry(draft, scaleFacts(known, day.day));
  return [entryOf(payload, takingsOf(payload, known))];
}

/**
 * Public demo: an invented slip in two lines, cash and card, that still holds the last day. So the visitor is
 * asked whether it does, and sees the sum. Without an earlier total, an ordinary figure.
 */
function example({ info, day }: StepContext): ScaleDraft {
  const facts = scaleFacts(withDay(info, day), day.day);
  const scales = (facts.scales.length > 0 ? facts.scales : [1]).map((no) => {
    const last = facts.previous[no];
    if (!last || last.printed_total === null || last.takings === null) return { no, text: "282,25+310,15" };
    const paper = Math.round(last.printed_total * 100) + Math.round(last.takings * 93);
    const cash = Math.round(paper * 0.48);
    return { no, text: `${padText(cash)}+${padText(paper - cash)}` };
  });
  return { scales, confirmed: false, ...(day.booking ? { replaces: day.booking.id } : {}), said: {} };
}

/**
 * The products that changing this total would take with it, for the owner: staff are refused such a change by the
 * server. Undefined until answered, null where it cannot be asked.
 */
function useProductsAtStake(bookingId: string | null): string | null {
  const [asked, setAsked] = useState<{ id: string; count: number | null } | null>(null);
  useEffect(() => {
    if (bookingId === null) return;
    let gone = false;
    const answer = (count: number | null) => {
      if (!gone) setAsked({ id: bookingId, count });
    };
    countScaleProducts({ booking_id: bookingId }).then(
      (result) => answer(result.ok ? result.data : null),
      () => answer(null),
    );
    return () => {
      gone = true;
    };
  }, [bookingId]);
  return asked !== null && asked.id === bookingId ? productsAtStake(asked.count) : null;
}

function ScaleSalesStep({ day, info, actor, draft, saveDraft, correcting, submit, onDone }: ClosingStepProps<ScaleDraft>) {
  const { shop, clock, outbox } = useTill();
  const [active, setActive] = useState<number | null>(null);
  const [help, setHelp] = useState(false);
  const [onPaper, setOnPaper] = useState(false);
  const [reason, say] = useTransient<string>(3_000);

  const own = outbox.entries("scale_sales").filter(isSaved).sort((a, b) => a.seq - b.seq);
  const known = withOwnTotals(withDay(info, day), own.map((e) => e.event));
  const facts = scaleFacts(known, day.day);
  const booking = day.booking;
  const atStake = useProductsAtStake(actor === "owner" && booking !== null ? booking.id : null);

  const refused = correcting?.event.kind === "scale_sales" ? correcting.event.payload : null;
  const filled: ScaleDraft | null =
    draft ??
    (refused
      ? {
          scales: refused.scales.map((s) => ("printed_total" in s ? { no: s.scale_no, text: padText(Math.round(s.printed_total * 100)) } : { no: s.scale_no, text: "", unused: true })),
          confirmed: false,
          ...(booking ? { replaces: booking.id } : {}),
          said: {},
        }
      : null);
  const form: ScaleDraft = filled ?? { ...emptyDraft([]), ...(booking ? { replaces: booking.id } : {}) };
  const rows = scaleRows(facts, form);
  const shown = rows.filter((r) => !r.gone);

  const save = async (payload: ScaleSales, takings: number | null) => {
    await submit(entryOf(payload, takings));
    saveDraft(null);
    onDone();
  };

  /** After a key that changes what is known: the next question, or the entry. */
  const advance = async (changed: ScaleDraft) => {
    const next = nextStep(changed, known, day.day);
    const kept = { ...changed, open: next.kind === "ask" ? next.ask.id : undefined };
    saveDraft(kept);
    // "Bórralo ahora" is only said of a total that would still be here after a restart.
    setOnPaper(!getBrowserDrafts().set(draftKey(shop.id, day.day, "scale_sales"), kept));
    if (next.kind === "ready") await save(next.payload, next.takings);
  };

  // -- what is there already -------------------------------------------------

  const figures = (rows: NonNullable<ClosingDay["booking"]>["scales"]) =>
    rows.map((s) => (
      <AmountRow key={s.scale_no} label={booking && booking.scales.length > 1 ? scaleName(s.scale_no) : "Total cobrado"} value={s.unused ? "no se usó" : formatEur(s.printed_total ?? 0)} />
    ));

  if (booking === null && filled === null && actor === "staff" && day.tickets.count > 0) {
    return (
      <StepFrame act={<ActColumn />}>
        <p className="text-lg">La tablet también ha vendido hoy. El total de la balanza lo apunta el encargado.</p>
      </StepFrame>
    );
  }

  if (booking !== null && draft === null && refused === null) {
    const inside = booking.day_to !== day.day;
    const several = booking.day_from !== booking.day_to;
    const amount = booking.takings === null ? "Apuntado" : formatEur(booking.takings);
    const savedOn = closingDayAt(new Date(booking.made_at));
    const locked = actor === "staff" && savedOn !== closingDayAt(clock.now());
    const change = () =>
      saveDraft({
        scales: booking.scales.map((s) => ({ no: s.scale_no, text: s.printed_total === null ? "" : padText(Math.round(s.printed_total * 100)), ...(s.unused ? { unused: true } : {}) })),
        confirmed: false,
        replaces: booking.id,
        said: {},
      });
    return (
      <StepFrame
        act={
          <ActColumn screen="saved" keys={inside || locked ? [] : [{ label: "Cambiar", onPress: change }]}>
            <div className="flex flex-col gap-2 text-lg">
              <p className="num text-xl font-bold">
                {inside
                  ? `${capital(dayOf(day.day))} está dentro del total ${ofDay(booking.day_to)}: ${amount}.`
                  : several
                    ? `${amount}, ${ofDay(booking.day_from)} y ${dayOf(booking.day_to)} juntos.`
                    : `${amount}, guardado a las ${formatTimeMadrid(booking.made_at)}.`}
              </p>
              {booking.earlier.filter((e) => e.takings !== booking.takings).map((e) => (
                <p key={e.made_at} className="num text-ink-muted">
                  Antes: {e.takings === null ? "apuntado" : formatEur(e.takings)}, a las {formatTimeMadrid(e.made_at)}.
                </p>
              ))}
              {atStake && !inside && <p className="font-semibold text-warn-ink">{atStake}</p>}
              {locked && !inside && <p className="text-ink-muted">Se guardó el {shortDay(savedOn)}. Para cambiarlo, habla con el encargado.</p>}
            </div>
          </ActColumn>
        }
      >
        <RowGroup title="Lo apuntado, como está en el papel">{figures(booking.scales)}</RowGroup>
      </StepFrame>
    );
  }

  // -- the first evening ever ------------------------------------------------

  if (facts.scales.length === 0 && filled === null) {
    const count = (n: number) => () => saveDraft(emptyDraft(Array.from({ length: n }, (_, i) => i + 1)));
    return (
      <StepFrame
        act={
          <ActColumn screen="how-many">
            <ChoiceKeys question="¿Cuántas balanzas cobran en esta tienda?" choices={[{ label: "1", onPress: count(1) }, { label: "2", onPress: count(2) }, { label: "3", onPress: count(3) }, { label: "Más", onPress: count(4) }]} />
            <InEnglish className="mt-2">How many scales take money in this shop?</InEnglish>
          </ActColumn>
        }
      >
        <p className="text-lg text-ink-muted">Solo se pregunta la primera vez.</p>
      </StepFrame>
    );
  }

  // -- the rows, and on the right the pad or what is asked --------------------

  const current = shown.find((r) => r.no === active) ?? shown.find((r) => !r.unused && r.text === "") ?? shown[0];
  const change = (no: number, to: Partial<ScaleDraft["scales"][number]>) => saveDraft(edited(form, rows.map((r) => (r.no === no ? { ...r, ...to } : r))));
  const nextRow = () => {
    const at = shown.findIndex((r) => r.no === current?.no);
    setActive(shown[(at + 1) % shown.length]?.no ?? null);
  };
  const addScale = () => {
    const no = Array.from({ length: 9 }, (_, i) => i + 1).find((n) => !shown.some((r) => r.no === n));
    if (no === undefined) return;
    saveDraft(edited(form, [...rows.filter((r) => r.no !== no), { no, text: "" }]));
    setActive(no);
  };
  const next = form.confirmed ? nextStep(form, known, day.day) : null;
  const used = shown.filter((r) => !r.unused);
  const sum = used.every((r) => readTotal(r.text) !== null) && used.length > 0 ? used.reduce((total, r) => total + (readTotal(r.text) ?? 0), 0) : null;
  const waits = missingWords(rows);

  const list = (
    <>
      {atStake && form.replaces !== undefined && (
        <div role="status" className="flex flex-col items-start gap-2 text-lg">
          <p className="font-semibold text-warn-ink">{atStake}</p>
          <Button onClick={() => saveDraft(null)}>Dejarlo como está</Button>
        </div>
      )}
      <RowGroup title="Total cobrado, ya con descuentos">
        {shown.map((r) => {
          const cents = readTotal(r.text);
          const last = facts.previous[r.no];
          return (
            <AmountRow
              key={r.no}
              label={shown.length > 1 || r.no > 1 ? scaleName(r.no) : "Total cobrado"}
              hint={last && last.takings !== null ? `${capital(dayOf(last.day))}: ${formatEur(last.takings)}` : undefined}
              value={r.unused ? "no se usó" : cents === null ? null : formatEur(cents / 100)}
              empty="sin apuntar"
              active={next === null && current?.no === r.no}
              answers={[UNUSED]}
              onActivate={() => {
                setActive(r.no);
                if (next !== null) saveDraft(edited(form, rows));
              }}
              onAnswer={() => change(r.no, { unused: true, text: "" })}
            />
          );
        })}
      </RowGroup>
      {next === null && (
        <div className="flex flex-wrap gap-3">
          {current?.unused && facts.scales.includes(current.no) && <Button onClick={() => change(current.no, { gone: true })}>Ya no está en la tienda</Button>}
          <Button onClick={addScale}>Otra balanza</Button>
          <Button aria-expanded={help} onClick={() => setHelp((open) => !open)}>
            ¿Qué número es?
          </Button>
        </div>
      )}
      {help && <p className="text-lg">{HELP}</p>}
    </>
  );

  if (next?.kind === "ask") {
    const { ask } = next;
    const tablet = (ask.id === "cleared" || ask.id === "which_not_cleared") && onPaper;
    const keys = ask.keys.map((key) => ({ label: key.label, onPress: () => void (key.draft === "form" ? saveDraft(edited(form, rows)) : advance(key.draft)) }));
    const quiet = ask.quiet && ask.quiet.draft !== "form" ? { label: ask.quiet.label, onPress: () => void advance(ask.quiet?.draft as ScaleDraft) } : undefined;
    if (tablet) {
      const payload = scaleEntry(form, facts);
      const takings = takingsOf(payload, known);
      return (
        <StepFrame act={<ActColumn screen="on-paper" action={{ label: `Apuntar ${formatEur(takings)}`, onPress: () => void save(payload, takings) }}><p className="text-xl font-bold">{ON_PAPER}</p></ActColumn>}>
          {list}
        </StepFrame>
      );
    }
    return (
      <StepFrame
        act={
          <ActColumn screen={ask.id}>
            {keys.length === 2 ? (
              <AskPanel question={ask.question} text={ask.text} sum={ask.sum} answers={[keys[0], keys[1]]} quiet={quiet} note={ask.note} english={ask.english} />
            ) : (
              <ChoiceKeys question={ask.question} choices={keys} />
            )}
          </ActColumn>
        }
      >
        {list}
      </StepFrame>
    );
  }

  if (next?.kind === "server") {
    const words: AskWords | null = QUESTION_WORDS[next.question.question]?.(next.question.data, { kind: "scale_sales", payload: next.payload }, known as ClosingInfo) ?? null;
    if (words) {
      const press = (choice: AskWords["answers"][number]) => ({
        label: choice.label,
        onPress: () => {
          if ("payload" in choice) {
            const payload = choice.payload as ScaleSales;
            void save(payload, takingsOf(payload, known));
          } else if (choice.then === "remove") {
            saveDraft(null);
            onDone();
          } else saveDraft(edited(form, rows));
        },
      });
      return (
        <StepFrame
          act={
            <ActColumn screen={next.question.question}>
              <AskPanel question={words.question} text={words.text} sum={words.sum} answers={[press(words.answers[0]), press(words.answers[1])]} quiet={words.quiet && press(words.quiet)} note={words.note} english={words.english} />
            </ActColumn>
          }
        >
          {list}
        </StepFrame>
      );
    }
  }

  return (
    <StepFrame
      act={
        <ActColumn
          screen="pad"
          figure={current && { label: shown.length > 1 ? scaleName(current.no) : "Total", value: current.unused ? "no se usó" : readTotal(current.text) === null ? "– €" : formatEur((readTotal(current.text) ?? 0) / 100), hint: current.text.includes("+") ? padShown(current.text) : undefined }}
          action={{
            label: sum === null ? "Apuntar el total" : `Apuntar ${formatEur(sum / 100)}`,
            waitsFor: reason ?? waits,
            onPress: () => void advance({ ...form, scales: rows, confirmed: true, said: {} }),
          }}
        >
          <NumberPad kind="eur" plus value={current?.text ?? ""} onChange={(text) => current && change(current.no, { text, unused: false })} next={shown.length > 1 ? nextRow : undefined} onRefused={say} />
        </ActColumn>
      }
    >
      {list}
      <InEnglish>The day&apos;s total, typed from the print-out of the shop&apos;s own scale.</InEnglish>
    </StepFrame>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "del sábado 26" */
const ofDay = (day: string) => `d${dayOf(day)}`;

export const scaleSalesStep = closingStep<ScaleDraft>({
  id: "scale_sales",
  draftSchema: ScaleDraftSchema,
  unsaved: (draft) => {
    if (draft.confirmed) return draft.open === "cleared" || draft.open === "which_not_cleared" ? "falta decir si está borrado" : "falta una respuesta";
    return draft.scales.some((s) => s.text !== "" || s.unused) ? "falta apuntar el total" : null;
  },
  flush: (draft, when, context) => (when === "finishing" ? finished(draft, context) : []),
  pastNote: "Si hoy ya se ha vendido en la balanza, no lo pongas aquí: esta noche el total llevará los dos días.",
  demoDraft: example,
  Screen: ScaleSalesStep,
});
