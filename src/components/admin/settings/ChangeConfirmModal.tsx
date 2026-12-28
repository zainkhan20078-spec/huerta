"use client";

import { Power, PowerOff, RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import type { ChangePlan } from "@/lib/features/menu";

function Listed({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-base font-bold">{title}</h3>
      <ul className="list-disc pl-5">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/** What to know before confirming, in one notice however much it is. */
function Warnings({ texts }: { texts: readonly string[] }) {
  if (texts.length === 0) return null;
  return (
    <Notice tone="warn">
      <ul className="flex flex-col gap-2">
        {texts.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </Notice>
  );
}

function Footer({ pending, onCancel, children }: { pending: boolean; onCancel: () => void; children: ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
      <Button size="lg" disabled={pending} onClick={onCancel}>
        Cancelar
      </Button>
      {children}
    </div>
  );
}

/** Asked before a switch that changes the tablets or takes other features with it. */
export function ChangeConfirmModal({ plan, pending, onCancel, onConfirm }: { plan: ChangePlan; pending: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Modal
      open
      dismissible={!pending}
      onClose={onCancel}
      title={plan.title}
      footer={
        <Footer pending={pending} onCancel={onCancel}>
          <Button
            size="lg"
            variant={plan.enabled ? "primary" : "danger"}
            loading={pending}
            icon={plan.enabled ? <Power className="size-6" aria-hidden /> : <PowerOff className="size-6" aria-hidden />}
            onClick={onConfirm}
          >
            {plan.enabled ? "Encender" : "Apagar"}
          </Button>
        </Footer>
      }
    >
      <div className="flex flex-col gap-4">
        <Listed title="Deja de funcionar" items={plan.stops} />
        <Listed title="Sigue funcionando" items={plan.keeps} />
        <Listed title="Se encenderá también, porque hace falta" items={plan.alsoOn} />
        <Warnings texts={plan.notes} />
        {plan.onTablets !== null && <p className="text-ink-muted">{plan.onTablets}</p>}
      </div>
    </Modal>
  );
}

export function RestoreDefaultsModal({
  differences,
  warnings,
  pending,
  onCancel,
  onConfirm,
}: {
  differences: readonly string[];
  warnings: readonly string[];
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open
      dismissible={!pending}
      onClose={onCancel}
      title="¿Restaurar los valores por defecto?"
      footer={
        <Footer pending={pending} onCancel={onCancel}>
          <Button size="lg" variant="primary" loading={pending} icon={<RotateCcw className="size-6" aria-hidden />} onClick={onConfirm}>
            Restaurar
          </Button>
        </Footer>
      }
    >
      <div className="flex flex-col gap-4">
        <Listed title="Cambiará" items={differences} />
        <Warnings texts={warnings} />
        <p className="text-ink-muted">No se borra ningún dato. Las tablets lo aplican solas, nunca a mitad de un ticket.</p>
      </div>
    </Modal>
  );
}
