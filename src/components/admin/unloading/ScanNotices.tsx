import { Camera } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { formatCount, formatInt } from "@/lib/money";
import { InvoiceScanSummary } from "./InvoiceScanSummary";
import { UNLOADING_SIGN_IN } from "./sign-in";
import type { CrateScanState } from "./useCrateScan";
import type { InvoiceScanState } from "./useInvoiceScan";

/** What a scan is doing right now, and how long that takes. The pressed key is the one that turns. */
function ScanProgress({ label, hint }: { label: string; hint: string }) {
  return (
    <p role="status" className="num max-w-[40rem]">
      <span className="font-semibold">{label}.</span> <span className="text-ink-muted">{hint}</span>
    </p>
  );
}

/** Errors start on the page's left edge and are read in one column. */
function Column({ children }: { children: ReactNode }) {
  return <div className="max-w-[40rem]">{children}</div>;
}

function uploadHint(files: number, requests: number): string {
  const what = formatCount(files, { one: "archivo", other: "archivos" });
  if (requests === 1) return `${what}. Puede tardar un minuto.`;
  return `${what} en ${formatCount(requests, { one: "envío", other: "envíos" })}. Puede tardar un minuto por envío.`;
}

/** "Escanear facturas": progress, the summary of what was read, or why nothing was. */
export function InvoiceScanNotice({ state, onClose }: { state: InvoiceScanState; onClose: () => void }): ReactNode {
  switch (state.status) {
    case "idle":
      return null;
    case "preparing":
      return <ScanProgress label="Preparando fotos" hint={`${formatInt(state.done)} de ${formatInt(state.total)}`} />;
    case "uploading":
      return <ScanProgress label="Leyendo las facturas" hint={uploadHint(state.files, state.requests)} />;
    case "done":
      return <InvoiceScanSummary result={state.result} onClose={onClose} />;
    case "error":
      return (
        <Column>
          <ErrorNotice
            title={state.code === "NO_SAVED_LINES" ? "No se ha guardado ninguna línea" : "No se han podido leer las facturas"}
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
        </Column>
      );
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

/** "Escanear cajas": progress, or why the photo could not be used. A ready scan opens AssignShopModal instead. */
export function CrateScanNotice({ state, onClose, onRetake }: { state: CrateScanState; onClose: () => void; onRetake: () => void }): ReactNode {
  switch (state.status) {
    case "idle":
    case "ready":
      return null;
    case "preparing":
      return <ScanProgress label="Preparando la foto" hint="Un momento." />;
    case "analyzing":
      return <ScanProgress label="Contando las cajas de la foto" hint="Un momento." />;
    case "error":
      return (
        <Column>
          <ErrorNotice
            title="No se ha podido leer la foto"
            error={state}
            signInHref={UNLOADING_SIGN_IN}
            action={
              state.code === "NO_DRAFT_LINES" ? (
                <Button variant="secondary" onClick={onClose}>
                  Cerrar
                </Button>
              ) : (
                <Button icon={<Camera className="size-5" aria-hidden />} onClick={onRetake}>
                  Repetir foto
                </Button>
              )
            }
          />
        </Column>
      );
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}
