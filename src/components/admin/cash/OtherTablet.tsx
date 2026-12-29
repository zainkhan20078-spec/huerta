"use client";

import { useRouter } from "next/navigation";
import { SilentQuestion, type SilentQuestionProps } from "@/components/pos/closing/cash/SilentQuestion";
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
