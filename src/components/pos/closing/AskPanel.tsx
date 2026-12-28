"use client";

import { useEffect, useId, useRef } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { Button } from "@/components/ui/Button";
import { SIGN_WORDS, type Sum } from "@/lib/admin/sum";
import { cn } from "@/lib/cn";

export interface AskAnswer {
  /** Says what it does, with its figure: "Sí: hoy son 592,40 €". */
  label: string;
  onPress: () => void;
}

export interface AskPanelProps {
  /** One fact, one question, as somebody in the shop would say it. */
  question: string;
  /** Under the question: what helps to answer it. */
  text?: string;
  /** Under that: the sum the answer decides. */
  sum?: Sum;
  /** The likelier answer first; with "Cambiar" or "Volver", that one first. */
  answers: readonly [AskAnswer, AskAnswer];
  /** One more way out, in plain text: "Otros días". */
  quiet?: AskAnswer;
  /** Under the keys: what happens if one does not know. */
  note?: string;
  /** The question in English, for the public demo. */
  english?: string;
  /** false in a list, where more than one question can stand ("Por enviar"). */
  takesFocus?: boolean;
}

/** So long a question hears nothing: the second tap of a double tap was meant for the key before it. */
const DEAF_MS = 400;

const CONTROLS = 'button:not(:disabled), a[href], input:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** The key the question came from or, if that went away (the number pad), the first key in its place. */
function wayBack(from: HTMLElement | null, around: readonly Element[]): HTMLElement | null {
  if (from?.isConnected && from !== document.body && !from.matches(":disabled")) return from;
  return around.find((place) => place.isConnected)?.querySelector<HTMLElement>(CONTROLS) ?? null;
}

function AskSum({ id, sum }: { id: string; sum: Sum }) {
  // A figure is never broken or cut: with enlarged text it goes under its label.
  const line = "relative flex flex-wrap gap-x-3 pl-6 leading-7";
  return (
    <dl id={id} className="num max-w-104 text-lg">
      {sum.terms.map((term, i) => (
        <div key={i} className={line}>
          <dt className="grow basis-0">{term.label}</dt>
          <dd className="ml-auto whitespace-nowrap">
            {term.sign !== "" && (
              <>
                <span aria-hidden className="absolute left-0 text-ink-muted">
                  {term.sign}
                </span>
                <span className="sr-only">{SIGN_WORDS[term.sign]}</span>
              </>
            )}
            {term.value}
          </dd>
        </div>
      ))}
      <div className={cn(line, "mt-1 border-t border-ink pt-1 font-bold")}>
        <dt className="grow basis-0">{sum.result.label}</dt>
        <dd className="ml-auto whitespace-nowrap">
          <span aria-hidden className="absolute left-0">
            =
          </span>
          <span className="sr-only">{SIGN_WORDS["="]}</span>
          {sum.result.value} {sum.result.unit}
        </dd>
      </div>
    </dl>
  );
}

/**
 * The one way Huerta asks something on the tablet: the question, two white keys of one size and at
 * most one quiet one. None is green, because a tired thumb takes the green key without reading.
 * It stands where the number pad was, or inside a Modal; the parent gives it room and padding.
 *
 * The question itself takes the focus, not an answer: a screen reader says it, and Enter held down
 * on the key before cannot answer it. Afterwards the focus goes back to where it came from.
 */
export function AskPanel({ question, text, sum, answers, quiet, note, english, takesFocus = true }: AskPanelProps) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  /** On the clock of the events. Not on screen yet: later than any tap. */
  const askedAt = useRef(Number.POSITIVE_INFINITY);
  const sentence = useRef<HTMLParagraphElement>(null);

  // Effects, not layout effects: a Modal opened together with the question moves the focus in its own.
  useEffect(() => {
    const box = panel.current;
    if (!takesFocus || !box) return;
    if (!box.contains(document.activeElement)) cameFrom.current = document.activeElement as HTMLElement | null;
    // All of them: what stands directly round the question may go away with it.
    const around: Element[] = [];
    for (let place = box.parentElement; place; place = place.parentElement) around.push(place);
    return () => {
      // Only if the focus went away with the question: a closed Modal or the parent may have placed it already.
      if (document.activeElement === null || document.activeElement === document.body) wayBack(cameFrom.current, around)?.focus();
    };
  }, [takesFocus]);

  useEffect(() => {
    askedAt.current = performance.now();
    if (!takesFocus) return;
    // As much of it as fits, and in any case its beginning: the focus alone scrolls a tall one (enlarged text) to its middle.
    panel.current?.focus({ preventScroll: true });
    for (const part of [panel.current, sentence.current]) part?.scrollIntoView({ block: "nearest" });
  }, [question, takesFocus]);

  /** `at` is when the finger came, not when a busy tablet got round to it. */
  const press = (answer: AskAnswer, at: number) => {
    if (at - askedAt.current < DEAF_MS) return;
    askedAt.current = at;
    answer.onPress();
  };

  const [questionId, textId, sumId, noteId] = ["question", "text", "sum", "note"].map((part) => `${id}-${part}`);
  const describedBy = [text && textId, sum && sumId, note && noteId].filter(Boolean).join(" ");
  return (
    <div
      ref={panel}
      role="group"
      aria-labelledby={questionId}
      aria-describedby={describedBy || undefined}
      tabIndex={takesFocus ? -1 : undefined}
      className="flex flex-col gap-4 rounded-card focus-visible:outline-offset-8"
    >
      <div className="flex flex-col gap-1">
        <p ref={sentence} id={questionId} className="num text-xl font-bold text-pretty">
          {question}
        </p>
        {english && <InEnglish>{english}</InEnglish>}
        {text && (
          <p id={textId} className="num text-lg text-ink-muted">
            {text}
          </p>
        )}
      </div>
      {sum && <AskSum id={sumId} sum={sum} />}
      {/* Side by side while both labels fit on one line, else one under the other: always one width. */}
      <div className="flex flex-wrap gap-3">
        {answers.map((answer, i) => (
          <div key={i} className="min-w-fit grow basis-[calc(50%-0.375rem)]">
            <Button size="lg" fullWidth className="num" onClick={(event) => press(answer, event.timeStamp)}>
              {answer.label}
            </Button>
          </div>
        ))}
      </div>
      {quiet && (
        <Button size="lg" variant="ghost" fullWidth className="num" onClick={(event) => press(quiet, event.timeStamp)}>
          {quiet.label}
        </Button>
      )}
      {note && (
        <p id={noteId} className="num text-ink-muted">
          {note}
        </p>
      )}
    </div>
  );
}
