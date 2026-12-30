"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { signInAccepted, signInOver, signInStarted } from "@/components/demo/sign-in-wait";
import { PIN_KEY, PinPad } from "@/components/ui/PinPad";
import { useMutation } from "@/hooks/useMutation";
import { shopIdFromPosPath } from "@/lib/auth/session-token";
import { forgetOwner } from "@/lib/client/owner-keys";
import { forgetCopies } from "@/lib/offline-pages/copy";
import { cn } from "@/lib/cn";
import { loginWithPin } from "./actions";

/** A check this slow says what it is doing. */
const SLOW_MS = 1_000;

export interface LoginFormProps {
  next: string | null;
  heading: string;
  /** Which till or area, under the heading. */
  detail?: string;
  /** The shop's crate already names it: keep the line for screen readers only. */
  detailHidden?: boolean;
  /** Public demo: a green key that enters with this published PIN. */
  demoPin?: string | null;
}

/**
 * The PIN keypad: a wrong PIN clears the circles and shows why in their place, the next digit
 * starts again; "Volver" sits in the keypad's empty cell. Digits and Backspace also work from a
 * keyboard.
 */
export function LoginForm({ next, heading, detail, detailHidden, demoPin }: LoginFormProps) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [slow, setSlow] = useState(false);
  const login = useMutation(loginWithPin);
  const { pending, error, run, reset } = login;

  const submit = useCallback(
    async (value: string) => {
      setSlow(false);
      const timer = setTimeout(() => setSlow(true), SLOW_MS);
      if (demoPin) signInStarted();
      const outcome = await run({ pin: value, next });
      clearTimeout(timer);
      if (!outcome.ok) {
        setPin("");
        signInOver();
        return;
      }
      // Somebody else may have been here before. A till is opened by its staff; elsewhere it is the owner who comes back.
      if (shopIdFromPosPath(outcome.data.redirectTo) !== null) forgetOwner();
      await forgetCopies();
      router.replace(outcome.data.redirectTo);
      // Setting the session cookie already made Next forget what it held (docs: cookies, Server Functions). Asking
      // once more would render the next screen twice, which a public demo server that has just started feels.
      if (!demoPin) router.refresh(); // demoPin: set on every PIN screen of the public demo, on none of a shop's
      if (demoPin) signInAccepted(outcome.data.redirectTo);
    },
    [run, next, router, demoPin],
  );

  const change = useCallback(
    (value: string) => {
      if (error) reset();
      setPin(value);
    },
    [error, reset],
  );

  // A keyboard types the same way the keys do (a laptop on the demo).
  const keys = useRef({ pin, pending, change, submit });
  useEffect(() => {
    keys.current = { pin, pending, change, submit };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { pin: typed, pending: busy, change: set, submit: send } = keys.current;
      if (busy || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Backspace") {
        set(typed.slice(0, -1));
        return;
      }
      if (!/^\d$/.test(e.key) || typed.length >= 4) return;
      const value = typed + e.key;
      set(value);
      if (value.length === 4) void send(value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="grid content-start gap-y-3 text-center">
      <h1 className="text-2xl font-bold lg:text-3xl">{heading}</h1>
      <InEnglish className="-mt-2">Enter the PIN</InEnglish>
      {detail && <p className={cn("-mt-2 text-lg font-semibold", detailHidden && "sr-only")}>{detail}</p>}
      {demoPin && (
        <button
          type="button"
          onClick={() => {
            if (pending) return;
            change(demoPin);
            void submit(demoPin);
          }}
          className="block min-h-16 w-full rounded-key border border-primary bg-primary px-4 py-2 text-lg font-semibold text-on-primary shadow-key-primary transition-transform duration-75 select-none focus-visible:outline-offset-3 active:scale-[0.98] active:shadow-none"
        >
          Entrar con el PIN {demoPin}
          <small lang="en" className="block text-sm font-normal">
            Use the demo PIN
          </small>
        </button>
      )}
      <PinPad
        value={pin}
        onChange={change}
        onComplete={(value) => void submit(value)}
        busy={pending}
        message={error?.message}
        note={pending && slow ? "Comprobando el PIN…" : undefined}
        corner={
          <Link href="/" prefetch={demoPin ? false : undefined} className={cn(PIN_KEY, "text-lg")}>
            <ArrowLeft className="size-6 shrink-0" aria-hidden />
            Volver
          </Link>
        }
      />
    </div>
  );
}
