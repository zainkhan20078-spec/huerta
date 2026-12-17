"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { PinPad } from "@/components/ui/PinPad";
import { useMutation } from "@/hooks/useMutation";
import { loginWithPin } from "./actions";

/** The PIN keypad: a wrong PIN clears the dots and shows why; "Volver" goes back to the launcher. */
export function LoginForm({ next, heading }: { next: string | null; heading: string }) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const login = useMutation(loginWithPin);

  const submit = async (value: string) => {
    const outcome = await login.run({ pin: value, next });
    if (!outcome.ok) {
      setPin("");
      return;
    }
    router.replace(outcome.data.redirectTo);
    router.refresh();
  };

  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-6">
      <h1 className="text-center text-2xl font-bold">{heading}</h1>
      <PinPad value={pin} onChange={setPin} onComplete={submit} disabled={login.pending} error={login.error !== null} />
      <div className="min-h-20 w-full">{login.error && <ErrorNotice error={login.error} />}</div>
      <ButtonLink href="/" variant="secondary" size="lg" fullWidth icon={<ArrowLeft className="size-6" aria-hidden />}>
        Volver
      </ButtonLink>
    </div>
  );
}
