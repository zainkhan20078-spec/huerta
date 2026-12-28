"use client";

import { Settings, SlidersHorizontal, Usb } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { TONE_CLASSES, type Tone } from "@/components/ui/tones";
import { useScaleSnapshot } from "@/hooks/useSerialScale";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/features/client";
import type { ScaleController } from "@/lib/scale/controller";
import type { ScaleSnapshot } from "@/lib/scale/types";

/** One line describing the connection, e.g. "Balanza: USB FTDI (0403:6001)" or "Simulador activo". */
export function scaleStatusText(scale: Pick<ScaleSnapshot, "status" | "error" | "portLabel">): { text: string; tone: Tone } {
  switch (scale.status) {
    case "connected":
      return { text: scale.portLabel ? `Balanza: ${scale.portLabel}` : "Balanza conectada", tone: "ok" };
    case "connecting":
      return { text: "Conectando balanza…", tone: "neutral" };
    case "simulated":
      return { text: "Simulador activo", tone: "warn" };
    case "unsupported":
      return { text: "Este navegador no admite balanza USB", tone: "neutral" };
    case "error":
      return { text: scale.error ?? "Error de balanza", tone: "alert" };
    case "idle":
      return { text: "Balanza sin conectar", tone: "neutral" };
  }
}

/** "Balanza conectada" switched off: the till neither searches for a scale nor shows its state. */
export const SCALE_OFF_STATUS: { text: string; tone: Tone } = { text: "Balanza apagada en Funciones", tone: "neutral" };

/**
 * Top-bar scale status, the one action the current state needs, and the settings button.
 * "Conectar balanza" is secondary: "Cobrar" stays the till's only green action.
 */
export function ScaleControls({ controller, onOpenSettings }: { controller: ScaleController; onOpenSettings: () => void }) {
  const scale = useScaleSnapshot(controller);
  const serialOn = useFeature("scale");
  const simulatorOn = useFeature("scale_simulator");
  const status = serialOn || scale.status === "simulated" ? scaleStatusText(scale) : SCALE_OFF_STATUS;
  const needsConnect = serialOn && (scale.status === "idle" || scale.status === "error" || scale.status === "connecting");
  return (
    <div className="flex items-center gap-2">
      <p className={cn("hidden max-w-56 text-sm font-semibold leading-tight xl:block", TONE_CLASSES[status.tone].text)}>{status.text}</p>
      {needsConnect && (
        <Button icon={<Usb className="size-6 text-warn" aria-hidden />} loading={scale.status === "connecting"} onClick={controller.connect}>
          Conectar balanza
        </Button>
      )}
      {simulatorOn && scale.status !== "simulated" && (scale.status === "unsupported" || !serialOn) && (
        <Button icon={<SlidersHorizontal className="size-6" aria-hidden />} onClick={controller.enableSimulation}>
          Usar simulador
        </Button>
      )}
      <IconButton label="Ajustes de la balanza" variant="secondary" icon={<Settings aria-hidden />} onClick={onOpenSettings} />
    </div>
  );
}
