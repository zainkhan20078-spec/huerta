"use client";

import { LoaderCircle, Settings, SlidersHorizontal, Usb } from "lucide-react";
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
 * What of the scale the header shows. A shop whose till is off weighs on its own scales: no weight and
 * no talk of a connection until somebody connects one to the tablet (in "Ajustes de la balanza").
 */
export function scaleParts(tillOn: boolean, status: ScaleSnapshot["status"]): { weight: boolean; connection: boolean } {
  const weight = tillOn || status === "connected" || status === "simulated";
  return { weight, connection: weight || status === "connecting" || status === "error" };
}

/**
 * Top-bar scale status, the one action the current state needs, and the settings button.
 * "Conectar balanza" is secondary: "Cobrar" stays the till's only green action. Phones show the
 * actions as icon keys with the same names.
 */
export function ScaleControls({ controller, onOpenSettings, demo = false }: { controller: ScaleController; onOpenSettings: () => void; demo?: boolean }) {
  const scale = useScaleSnapshot(controller);
  const serialOn = useFeature("scale");
  const simulatorOn = useFeature("scale_simulator");
  const { connection } = scaleParts(useFeature("till"), scale.status);
  const status = serialOn || scale.status === "simulated" ? scaleStatusText(scale) : SCALE_OFF_STATUS;
  // The demo's simulator is not something to look at; a real shop's is.
  if (demo && scale.status === "simulated") status.tone = "neutral";
  const needsConnect = serialOn && (scale.status === "idle" || scale.status === "error" || scale.status === "connecting");
  const connecting = scale.status === "connecting";
  return (
    <div className="flex items-center gap-2">
      {connection && (
        <>
          <p className={cn("hidden max-w-56 text-sm leading-tight font-semibold xl:block low:hidden", TONE_CLASSES[status.tone].text)}>{status.text}</p>
          {needsConnect && (
            <>
              <Button icon={<Usb className="size-6 text-warn" aria-hidden />} loading={connecting} onClick={controller.connect} className="max-sm:hidden low:hidden">
                Conectar balanza
              </Button>
              <IconButton
                label="Conectar balanza"
                variant="secondary"
                icon={connecting ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Usb className="text-warn" aria-hidden />}
                disabled={connecting}
                aria-busy={connecting || undefined}
                onClick={controller.connect}
                className="sm:hidden low:inline-flex"
              />
            </>
          )}
          {simulatorOn && scale.status !== "simulated" && (scale.status === "unsupported" || !serialOn) && (
            <>
              <Button icon={<SlidersHorizontal className="size-6" aria-hidden />} onClick={controller.enableSimulation} className="max-sm:hidden low:hidden">
                Usar simulador
              </Button>
              <IconButton label="Usar simulador" variant="secondary" icon={<SlidersHorizontal aria-hidden />} onClick={controller.enableSimulation} className="sm:hidden low:inline-flex" />
            </>
          )}
        </>
      )}
      <IconButton label="Ajustes de la balanza" variant="secondary" icon={<Settings aria-hidden />} onClick={onOpenSettings} />
    </div>
  );
}
