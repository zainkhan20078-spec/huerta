"use client";

import { useCallback, useState } from "react";
import type { Product } from "@/lib/contracts";
import { randomUuid } from "@/lib/pos/device";
import type { SpoilageTarget } from "@/lib/pos/spoilage-client";

export interface SpoilageMode {
  /** Merma mode is on: a product tap opens the merma confirmation instead of adding a ticket line. */
  active: boolean;
  /** The merma waiting for confirmation (the dialog is open), or null. */
  target: SpoilageTarget | null;
  toggle: () => void;
  /** A product was tapped in merma mode with a valid weight (or one was typed): open the confirmation. */
  confirm: (product: Product, grams: number, typed?: boolean) => void;
  /** Close the confirmation and stay in merma mode. */
  cancel: () => void;
  /** The merma was stored: close the confirmation and go back to selling. */
  finish: () => void;
}

/** The till's "Merma" switch and the merma waiting for confirmation. */
export function useSpoilageMode(): SpoilageMode {
  const [active, setActive] = useState(false);
  const [target, setTarget] = useState<SpoilageTarget | null>(null);

  const toggle = useCallback(() => setActive((on) => !on), []);
  // One event id per confirmation: retries from the dialog reuse it, so the server never counts it twice.
  const confirm = useCallback((product: Product, grams: number, typed?: boolean) => setTarget({ eventId: randomUuid(), product, grams, typed }), []);
  const cancel = useCallback(() => setTarget(null), []);
  const finish = useCallback(() => {
    setTarget(null);
    setActive(false);
  }, []);

  return { active, target, toggle, confirm, cancel, finish };
}
