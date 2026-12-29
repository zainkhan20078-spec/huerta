"use client";

import { useRouter } from "next/navigation";

/** The one line the till says instead of leaving. */
export const STAYS_OFFLINE = "Sin conexión: la caja se queda abierta.";

const PROBE_MS = 3_000;

/** navigator.onLine stays true on a Wi-Fi with no way out, so the server is asked too, and whatever it answers will do. */
export async function canLoadPages(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    await fetch("/manifest.webmanifest", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(PROBE_MS) });
    return true;
  } catch {
    return false;
  }
}

/**
 * For a link that leads out of the till. The next page comes from the server, and without it the tablet
 * shows the browser's own error page, from which the till does not come back: the link is followed only
 * when a page can be loaded, and otherwise `onStay` says why nothing happened.
 */
export function useLeaveTill(onStay: () => void): (href: string) => (event: { preventDefault: () => void }) => void {
  const router = useRouter();
  return (href) => (event) => {
    event.preventDefault();
    void canLoadPages().then((can) => (can ? router.push(href) : onStay()));
  };
}
