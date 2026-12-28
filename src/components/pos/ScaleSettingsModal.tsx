"use client";

import { Plug, Unplug, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Toggle } from "@/components/ui/Toggle";
import { TONE_CLASSES } from "@/components/ui/tones";
import { useScaleSettings, useScaleSnapshot } from "@/hooks/useSerialScale";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/features/client";
import type { ScaleController } from "@/lib/scale/controller";
import { writeScaleSettings } from "@/lib/scale/settings";
import { BAUD_RATES, POLL_COMMANDS, type BaudRate, type PollCommand } from "@/lib/scale/types";
import { SCALE_OFF_STATUS, scaleStatusText } from "./ScaleControls";

const POLL_LABELS: Record<PollCommand, string> = {
  none: "Continuo",
  W: "W + Intro",
  ENQ: "ENQ (05)",
};

/** "Ajustes de la balanza": serial settings, connect / disconnect and the simulator. Mount it only while open. */
export function ScaleSettingsModal({ controller, onClose }: { controller: ScaleController; onClose: () => void }) {
  const scale = useScaleSnapshot(controller);
  const settings = useScaleSettings();
  const serialOn = useFeature("scale");
  const simulatorOn = useFeature("scale_simulator");
  const status = serialOn || scale.status === "simulated" ? scaleStatusText(scale) : SCALE_OFF_STATUS;
  const simulated = scale.status === "simulated";
  return (
    <Modal
      open
      onClose={onClose}
      title="Ajustes de la balanza"
      size="lg"
      footer={
        <Button fullWidth size="lg" icon={<X className="size-6" aria-hidden />} onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        {/* With the simulator on, the notice below says it. */}
        {!simulated && <p className={cn("text-base font-semibold", TONE_CLASSES[status.tone].text)}>{status.text}</p>}

        {serialOn && (
          <>
            <section className="flex flex-col gap-2">
              <h3 className="text-lg font-bold">Velocidad (baudios)</h3>
              <SegmentedControl<BaudRate>
                label="Velocidad del puerto serie"
                fullWidth
                size="lg"
                value={settings.baudRate}
                onChange={(baudRate) => writeScaleSettings({ ...settings, baudRate })}
                options={BAUD_RATES.map((b) => ({ value: b, label: <span className="num">{b}</span> }))}
              />
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="text-lg font-bold">Petición de peso</h3>
              <p className="text-sm text-ink-muted">Solo para balanzas que envían el peso cuando se les pide (cada 200 ms).</p>
              <SegmentedControl<PollCommand>
                label="Comando de petición de peso"
                fullWidth
                size="lg"
                value={settings.poll}
                onChange={(poll) => writeScaleSettings({ ...settings, poll })}
                options={POLL_COMMANDS.map((p) => ({ value: p, label: POLL_LABELS[p] }))}
              />
            </section>
          </>
        )}

        <section className="flex flex-wrap items-center gap-3">
          {!serialOn ? null : scale.status === "connected" ? (
            <Button size="lg" icon={<Unplug className="size-6" aria-hidden />} onClick={controller.disconnect}>
              Desconectar
            </Button>
          ) : scale.status !== "unsupported" ? (
            <Button variant="primary" size="lg" icon={<Plug className="size-6" aria-hidden />} loading={scale.status === "connecting"} onClick={controller.connect}>
              Conectar balanza
            </Button>
          ) : null}
          {simulatorOn && (
            <Toggle
              label="Usar simulador"
              tone="primary"
              checked={simulated}
              onChange={(on) => (on ? controller.enableSimulation() : controller.disableSimulation())}
            />
          )}
        </section>

        {serialOn && scale.status === "unsupported" && (
          <Notice tone="info" title="Web Serial no disponible">
            Usa Chrome o Edge en un ordenador o tablet con USB para conectar la balanza.{simulatorOn && " Mientras tanto puedes vender con el simulador."}
          </Notice>
        )}
        {simulated && (
          <Notice tone="warn" title="Simulador activo">
            El peso no viene de la balanza. Úsalo solo para pruebas.
          </Notice>
        )}
      </div>
    </Modal>
  );
}
