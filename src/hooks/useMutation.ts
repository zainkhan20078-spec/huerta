"use client";

import { unstable_rethrow } from "next/navigation";
import { useCallback, useState } from "react";
import { toOutcome, type ApiResult, type Outcome, type RequestError } from "@/lib/client/request";
import type { ActionResult } from "@/lib/contracts";

/** A server action call that rejects (offline, or a new deploy removed the action) never reaches our code. */
const UNREACHABLE: RequestError = {
  code: "NETWORK",
  message: "No se ha podido contactar con el servidor. Revisa la conexión e inténtalo de nuevo.",
};

export interface Mutation<Args extends unknown[], T> {
  /** Runs the call. Resolves with the outcome; on failure `error` is also set for <ErrorNotice>. */
  run: (...args: Args) => Promise<Outcome<T>>;
  pending: boolean;
  error: RequestError | null;
  /** Clears `error` (e.g. when the user edits the form again). */
  reset: () => void;
}

/**
 * The one way a component runs a write: a server action (ActionResult) or a route
 * handler call (ApiResult from requestJson). Usage:
 *
 *   const save = useMutation(createManualItem);
 *   const outcome = await save.run(payload);
 *   if (outcome.ok) onDone("Producto añadido");
 *   …
 *   {save.error && <ErrorNotice error={save.error} signInHref={loginHref(path)} />}
 *   <Button loading={save.pending} onClick={…}>Guardar</Button>
 */
export function useMutation<Args extends unknown[], T>(fn: (...args: Args) => Promise<ActionResult<T> | ApiResult<T>>): Mutation<Args, T> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<RequestError | null>(null);

  const run = useCallback(
    async (...args: Args): Promise<Outcome<T>> => {
      setPending(true);
      setError(null);
      let outcome: Outcome<T>;
      try {
        outcome = toOutcome(await fn(...args));
      } catch (err) {
        // redirect() / notFound() inside a server action reject the call on purpose: let Next handle them.
        unstable_rethrow(err);
        outcome = { ok: false, error: UNREACHABLE };
      }
      setPending(false);
      if (!outcome.ok) setError(outcome.error);
      return outcome;
    },
    [fn],
  );

  const reset = useCallback(() => setError(null), []);
  return { run, pending, error, reset };
}
