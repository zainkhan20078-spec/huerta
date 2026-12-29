"use client";

import { Button } from "@/components/ui/Button";
import { ANSWERS_WITHIN_MS, silentQuestion, switchOn, type SilentCash } from "@/lib/closing/cash-words";

export interface SilentQuestionProps {
  cash: SilentCash;
  day: string;
  /** The shop's time. Every tablet says a word within a minute and a half: until then nobody is asked. Left out: asked at once. */
  now?: Date;
  busy?: boolean;
  onAnswer: (used: boolean) => void;
  /** "Esa tablet ya no se usa": the owner's, for good. Given, it is his screen: he may change every answer (decision 93). */
  onRetire?: () => void;
}

/** "¿Se ha usado después?" (decision 81): one answer and the result is there, or what to do for it. The shop is not asked about a tablet the owner has answered for. */
export function SilentQuestion({ cash, day, now, busy = false, onAnswer, onRetire }: SilentQuestionProps) {
  const { silent, others_used, owner_said } = cash;
  const mine = onRetire !== undefined;
  const asked = mine || cash.asked === undefined ? silent : cash.asked;
  if (now && now.getTime() - Date.parse(silent.since) < ANSWERS_WITHIN_MS) {
    return (
      <p role="status" className="text-lg font-semibold">
        Comprobando la otra tablet…
      </p>
    );
  }
  if (asked === null) {
    return (
      <p role="status" className="text-lg font-semibold">
        {silent.count === 1 ? "Enciende la otra tablet para saber si cuadra." : "Enciende las otras tablets para saber si cuadra."}
      </p>
    );
  }
  const { question, no, yes } = silentQuestion(asked, day);
  // The shop's "Sí" is not his: he can still say it himself.
  const used = others_used === true && (!mine || (owner_said?.used === true && !cash.asked));
  return (
    <div role="group" aria-label="La otra tablet" className="flex flex-col gap-2">
      <p role="status" className="num text-lg font-semibold">
        {used ? switchOn(asked.count) : question}
      </p>
      <div className="flex flex-wrap gap-2 *:grow">
        <Button size="lg" disabled={busy} onClick={() => onAnswer(false)}>
          {used ? "No se ha usado" : no}
        </Button>
        {!used && (
          <Button size="lg" disabled={busy} onClick={() => onAnswer(true)}>
            {yes}
          </Button>
        )}
        {onRetire && (
          <Button size="lg" disabled={busy} onClick={onRetire}>
            {silent.count === 1 ? "Esa tablet ya no se usa" : "Esas tablets ya no se usan"}
          </Button>
        )}
      </div>
    </div>
  );
}
