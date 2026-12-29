"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SilentQuestion, type SilentQuestionProps } from "@/components/pos/closing/cash/SilentQuestion";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { useMutation } from "@/hooks/useMutation";
import { answerSilentTablet } from "../day-close/actions";

/** The same question as on the tablet, for the owner and for past days too, with "ya no se usa". */
export function OtherTablet({ countId, day, cash }: { countId: string } & Pick<SilentQuestionProps, "day" | "cash">) {
  const router = useRouter();
  const answer = useMutation(answerSilentTablet);
  const say = async (what: "unused" | "used" | "retired") => {
    if ((await answer.run({ count_id: countId, answer: what })).ok) router.refresh();
  };
  return (
    <div className="flex flex-col gap-2">
      <SilentQuestion cash={cash} day={day} busy={answer.pending} onAnswer={(used) => void say(used ? "used" : "unused")} onRetire={() => void say("retired")} />
      {answer.error && <ErrorNotice error={answer.error} />}
    </div>
  );
}

/**
 * A "No, no se ha usado" said by mistake can be taken back (decisions 85 and 88): the question again, on request.
 * "No" is stored too: then it is his answer, and the shop cannot change it any more (decision 93).
 */
export function ChangeAnswer({ countId, day, answered }: { countId: string; day: string; answered: NonNullable<SilentQuestionProps["cash"]["silent"]> }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const answer = useMutation(answerSilentTablet);
  const say = async (what: "unused" | "used" | "retired") => {
    if ((await answer.run({ count_id: countId, answer: what })).ok) {
      setAsking(false);
      router.refresh();
    }
  };
  if (!asking) {
    return (
      <div>
        <Button size="lg" onClick={() => setAsking(true)}>
          Cambiar la respuesta
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <SilentQuestion cash={{ silent: answered, others_used: null, missing: ["silent_tablet"] }} day={day} busy={answer.pending} onAnswer={(used) => void say(used ? "used" : "unused")} onRetire={() => void say("retired")} />
      {answer.error && <ErrorNotice error={answer.error} />}
    </div>
  );
}
