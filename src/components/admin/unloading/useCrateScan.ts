"use client";

import { useCallback, useEffect, useState } from "react";
import type { AnalyzeCratePhotoResponse } from "@/lib/contracts";
import { analyzeCratePhoto } from "@/lib/client/ai-api";
import { ImageCompressionError, prepareUploads } from "@/lib/client/compress-image";

export type CrateScanState =
  | { status: "idle" }
  | { status: "preparing" }
  | { status: "analyzing"; photoUrl: string }
  | { status: "ready"; key: number; analysis: AnalyzeCratePhotoResponse; photoUrl: string }
  | { status: "error"; code: string; message: string };

const NO_LINES_MESSAGE = "No quedan cajas pendientes en ninguna factura. Escanea primero las facturas.";

/**
 * "Scan Crates (Descarga)": compress -> POST /api/ai/analyze-crate-photo with the draft
 * line ids. Owns the photo's object URL: it is revoked as soon as the state stops
 * referencing it (modal closed, error, new scan, unmount).
 */
export function useCrateScan() {
  const [state, setState] = useState<CrateScanState>({ status: "idle" });
  const photoUrl = state.status === "analyzing" || state.status === "ready" ? state.photoUrl : null;

  useEffect(() => {
    if (!photoUrl) return;
    return () => URL.revokeObjectURL(photoUrl);
  }, [photoUrl]);

  const scan = useCallback(async (file: File, invoiceLineIds: readonly string[]) => {
    if (invoiceLineIds.length === 0) {
      setState({ status: "error", code: "NO_DRAFT_LINES", message: NO_LINES_MESSAGE });
      return;
    }
    setState({ status: "preparing" });
    let photo: File;
    try {
      [photo] = await prepareUploads([file], { accept: "images", maxFiles: 1 });
    } catch (err) {
      setState(
        err instanceof ImageCompressionError
          ? { status: "error", code: err.code, message: err.message }
          : { status: "error", code: "PREPARE_FAILED", message: "No se ha podido preparar la foto. Repítela." },
      );
      return;
    }

    const url = URL.createObjectURL(photo);
    setState({ status: "analyzing", photoUrl: url });
    const res = await analyzeCratePhoto(photo, invoiceLineIds);
    if (!res.ok) {
      setState({ status: "error", code: res.code, message: res.code === "NO_DRAFT_LINES" ? NO_LINES_MESSAGE : res.message });
      return;
    }
    setState({ status: "ready", key: Date.now(), analysis: res.data, photoUrl: url });
  }, []);

  const reset = useCallback(() => setState({ status: "idle" }), []);
  const busy = state.status === "preparing" || state.status === "analyzing";
  return { state, busy, scan, reset };
}
