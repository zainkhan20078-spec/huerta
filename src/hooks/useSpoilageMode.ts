"use client";

import { useCallback, useState } from "react";
import type { Product } from "@/lib/contracts";
import type { Entry } from "@/lib/offline/outbox";
import { randomUuid } from "@/lib/pos/device";

/** The waste sheet that is open. The entry's id is made with it, so that two taps on its green key store one entry. */
export interface WasteTarget {
  id: string;
  product: Product;
  /** An entry the server refused, to be put right: it keeps its id. */
  correcting?: Entry;
}

export interface SpoilageMode {
  /** Merma mode is on: a product tap opens the waste sheet instead of adding a ticket line. */
  active: boolean;
  target: WasteTarget | null;
  toggle: () => void;
  open: (product: Product, correcting?: Entry) => void;
  /** Close the sheet and stay in merma mode. */
  cancel: () => void;
  /** The entry is stored: close the sheet and go back to selling. */
  finish: () => void;
}

/** The till's "Merma" key and the waste sheet. */
export function useSpoilageMode(): SpoilageMode {
  const [active, setActive] = useState(false);
  const [target, setTarget] = useState<WasteTarget | null>(null);

  const toggle = useCallback(() => setActive((on) => !on), []);
  const open = useCallback((product: Product, correcting?: Entry) => setTarget({ id: correcting?.id ?? randomUuid(), product, correcting }), []);
  const cancel = useCallback(() => setTarget(null), []);
  const finish = useCallback(() => {
    setTarget(null);
    setActive(false);
  }, []);

  return { active, target, toggle, open, cancel, finish };
}
