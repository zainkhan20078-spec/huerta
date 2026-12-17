import { Camera } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Spinner } from "@/components/ui/Spinner";
import { formatCount, formatInt } from "@/lib/money";
import { InvoiceScanSummary } from "./InvoiceScanSummary";
import { UNLOADING_SIGN_IN } from "./sign-in";
import type { CrateScanState } from "./useCrateScan";
import type { InvoiceScanState } from "./useInvoiceScan";

/** What a scan is doing right now: the spinner line and one line of detail. */
function ScanProgress({ label, hint }: { label: string; hint: string }) {
  return (
    <Card className="flex flex-col items-center gap-1 p-4 text-center">
      <Spinner label={label} />
      <p className="num text-sm text-ink-muted">{hint}</p>
    </Card>
  );
}

function uploadHint(files: number, requests: number): string {
  const what = formatCount(files, { one: "archivo", other: "archivos" });
  if (requests === 1) return `${what}. Puede tardar un minuto.`;
  return `${what} en ${formatCount(requests, { one: "envío", other: "envíos" })}. Puede tardar un minuto por envío.`;
}

/** "Scan Facturas": progress, the summary of what was read, or why nothing was. */
export function InvoiceScanNotice({ state, onClose }: { state: InvoiceScanState; onClose: () => void }): ReactNode {
  switch (state.status) {
    case "idle":
      return null;
    case "preparing":
      return <ScanProgress label="Preparando fotos" hint={`${formatInt(state.done)} / ${formatInt(state.total)}`} />;
    case "uploading":
      return <ScanProgress label="Leyendo facturas con IA" hint={uploadHint(state.files, state.requests)} />;
    case "done":
      return <InvoiceScanSummary result={state.result} onClose={onClose} />;
    case "error":
      return (
        <ErrorNotice
          title="No se han podido leer las facturas"
          error={state}
          signInHref={UNLOADING_SIGN_IN}
          action={
            <Button variant="secondary" onClick={onClose}>
              Cerrar
            </Button>
          }
        >
          {state.fileErrors.length > 0 && (
            <ul aria-label="Avisos de cada archivo" className="mt-1 list-disc pl-5">
              {state.fileErrors.map((e, i) => (
                <li key={`${e.file}-${i}`}>
                  <span className="font-semibold">{e.file}</span>: {e.message}
                </li>
              ))}
            </ul>
          )}
        </ErrorNotice>
      );
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

/** "Scan Crates (Descarga)": progress, or why the photo could not be used. A ready scan opens AssignShopModal instead. */
export function CrateScanNotice({ state, onClose, onRetake }: { state: CrateScanState; onClose: () => void; onRetake: () => void }): ReactNode {
  switch (state.status) {
    case "idle":
    case "ready":
      return null;
    case "preparing":
      return <ScanProgress label="Preparando la foto" hint="Un momento…" />;
    case "analyzing":
      return <ScanProgress label="Contando cajas con IA" hint="Un momento…" />;
    case "error":
      return (
        <ErrorNotice
          title={state.code === "UNREADABLE_PHOTO" ? "No se ha podido leer la foto" : "No se ha podido analizar la foto"}
          error={state}
          signInHref={UNLOADING_SIGN_IN}
          action={
            state.code === "NO_DRAFT_LINES" ? (
              <Button variant="secondary" onClick={onClose}>
                Cerrar
              </Button>
            ) : (
              <Button variant="danger" icon={<Camera className="size-5" aria-hidden />} onClick={onRetake}>
                Repetir foto
              </Button>
            )
          }
        />
      );
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}
