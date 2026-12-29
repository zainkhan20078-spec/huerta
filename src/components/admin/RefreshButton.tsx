"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { Toast, TOAST_MS } from "@/components/ui/Toast";
import { canLoadPages } from "@/hooks/useLeaveTill";

/**
 * "Actualizar": re-fetches the page's server data (new sales or transfer requests). Without signal
 * that would lose the page: it stays, and says so (`offlineText`).
 */
export function RefreshButton({ offlineText = "Sin conexión. Esta pantalla sigue aquí como estaba." }: { offlineText?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [stayed, setStayed] = useState(false);
  const refresh = async () => {
    if (await canLoadPages()) return startTransition(() => router.refresh());
    setStayed(true);
    setTimeout(() => setStayed(false), TOAST_MS);
  };
  return (
    <>
      <Button size="lg" loading={pending} icon={<RefreshCw className="size-5" aria-hidden />} onClick={() => void refresh()}>
        Actualizar
      </Button>
      {stayed && <Toast text={{ offline: offlineText }} onDismiss={() => setStayed(false)} placement="owner" className="print:hidden" />}
    </>
  );
}
