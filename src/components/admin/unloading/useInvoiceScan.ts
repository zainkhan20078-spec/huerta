"use client";

import { useCallback, useState } from "react";
import { invoiceFileErrors, parseInvoices, uploadBatches } from "@/lib/client/ai-api";
import { ImageCompressionError, prepareUploads } from "@/lib/client/compress-image";
import type { ParseInvoicesResponse } from "@/lib/contracts";

export type InvoiceScanState =
  | { status: "idle" }
  | { status: "preparing"; done: number; total: number }
  /** `requests`: the files go in this many requests, one after another (see uploadBatches). */
  | { status: "uploading"; files: number; requests: number }
  | { status: "done"; result: ParseInvoicesResponse }
  /** `fileErrors`: why each file could not be read, when the server said so (else []). */
  | { status: "error"; code: string; message: string; fileErrors: ParseInvoicesResponse["errors"] };

/** "Escanear facturas": compress -> POST /api/ai/parse-invoices (in batches) -> summary; `onParsed` refreshes the drafts. */
export function useInvoiceScan(onParsed: () => void) {
  const [state, setState] = useState<InvoiceScanState>({ status: "idle" });

  const scan = useCallback(
    async (selection: File[]) => {
      setState({ status: "preparing", done: 0, total: selection.length });
      let files: File[];
      try {
        files = await prepareUploads(selection, {
          accept: "images-and-pdf",
          onProgress: (done, total) => setState({ status: "preparing", done, total }),
        });
      } catch (err) {
        setState(
          err instanceof ImageCompressionError
            ? { status: "error", code: err.code, message: err.message, fileErrors: [] }
            : { status: "error", code: "PREPARE_FAILED", message: "No se han podido preparar las fotos. Inténtalo de nuevo.", fileErrors: [] },
        );
        return;
      }

      const batches = uploadBatches(files);
      setState({ status: "uploading", files: files.length, requests: batches.length });
      const res = await parseInvoices(batches);
      if (!res.ok) {
        setState({ status: "error", code: res.code, message: res.message, fileErrors: invoiceFileErrors(res.details) });
        return;
      }
      setState({ status: "done", result: res.data });
      // Lines may have been created even when some files failed.
      if (res.data.invoices.length > 0) onParsed();
    },
    [onParsed],
  );

  const reset = useCallback(() => setState({ status: "idle" }), []);
  const busy = state.status === "preparing" || state.status === "uploading";
  return { state, busy, scan, reset };
}
