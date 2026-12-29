"use client";

import { Button } from "@/components/ui/Button";
import { useDeaf } from "@/hooks/useDeaf";

/**
 * More answers than the two of an AskPanel: white keys of one size under the sentence, none green, deaf for the
 * first 400 ms like every question.
 */
export function ChoiceKeys({ question, choices }: { question: string; choices: readonly { label: string; onPress: () => void }[] }) {
  const awake = useDeaf(question);
  return (
    <div role="group" aria-label={question} className="flex flex-col gap-3">
      <p className="num text-xl font-bold text-pretty">{question}</p>
      {choices.map((choice) => (
        <Button key={choice.label} size="lg" fullWidth className="num" onClick={awake(choice.onPress)}>
          {choice.label}
        </Button>
      ))}
    </div>
  );
}
