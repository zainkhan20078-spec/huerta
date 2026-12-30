"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/Button";
import { loginHref } from "@/lib/auth/login-href";
import { renewCopy } from "@/lib/offline-pages/copy";
import { CopyLine } from "./CopyLine";
import { useCopyOf, useKeepCopy } from "./useKeepCopy";

const TRY_MS = 20_000;

/**
 * "Abrir sin red" on "Compra": keeps the copy of this day's list. Opened from one, it says so and looks for the network;
 * once the list has come it is drawn anew, but not under an open product. `asOf`: when the list was worked out.
 */
export function PurchaseCopy({ address, on, asOf }: { address: string; on: boolean; asOf: string }) {
  const router = useRouter();
  const copy = useCopyOf(asOf);
  const [needsPin, setNeedsPin] = useState(false);
  const old = copy !== null;
  useKeepCopy(address, on);

  useEffect(() => {
    if (!old) return;
    let over = false;
    const look = async () => {
      if (document.visibilityState === "hidden") return;
      const result = await renewCopy(address);
      if (over) return;
      setNeedsPin(result === "login");
      if ((result === "kept" || result === "off") && document.querySelector("dialog[open]") === null) router.refresh();
    };
    const timer = setInterval(() => void look(), TRY_MS);
    const now = () => void look();
    window.addEventListener("online", now);
    return () => {
      over = true;
      clearInterval(timer);
      window.removeEventListener("online", now);
    };
  }, [old, address, router]);

  return (
    <>
      {/* On a phone the line stays over the list's own header (MarketList), also where the browser opens it half-way down. */}
      {old && <style>{`@media (max-width:639px){:root{--copy-line:${needsPin ? "6.5rem" : "2.25rem"}}}`}</style>}
      <CopyLine
        copy={copy}
        className="-mx-4 -mt-4 mb-4 lg:-mx-6 lg:-mt-6 lg:px-6 max-sm:sticky max-sm:top-[var(--demo-strip,0px)] max-sm:z-10 max-sm:h-(--copy-line)"
        lead={needsPin ? "Sesión caducada" : undefined}
        action={
          needsPin && (
            <a href={loginHref(address)} className={buttonClass({ variant: "secondary", size: "lg" })}>
              Introducir PIN
            </a>
          )
        }
      />
    </>
  );
}
