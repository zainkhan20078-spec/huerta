"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/Button";

/** "Actualizar": re-fetches the page's server data (new sales or transfer requests). */
export function RefreshButton() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button variant="secondary" loading={pending} icon={<RefreshCw className="size-5" aria-hidden />} onClick={() => startTransition(() => router.refresh())}>
      Actualizar
    </Button>
  );
}
