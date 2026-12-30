"use client";

import { RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { useMutation } from "@/hooks/useMutation";
import { forgetOwner } from "@/lib/client/owner-keys";
import { forgetCopies } from "@/lib/offline-pages/copy";
import { restartDemo } from "@/lib/public-demo/actions";

/** Public demo only, at the foot of the launcher: forgets what this visitor changed, after asking. */
export function RestartDemo() {
  const [asking, setAsking] = useState(false);
  const { run, pending, error, reset } = useMutation(restartDemo);

  const close = () => {
    setAsking(false);
    reset();
  };
  const confirm = async () => {
    if (!(await run()).ok) return;
    forgetOwner();
    await forgetCopies();
    close();
  };

  return (
    <>
      <Button variant="ghost" icon={<RotateCcw className="size-5" aria-hidden />} onClick={() => setAsking(true)}>
        <span className="text-left">
          Empezar de nuevo
          <small lang="en" className="block text-sm font-normal text-ink-muted">
            Start again
          </small>
        </span>
      </Button>
      {asking && (
        <Modal
          open
          dismissible={!pending}
          onClose={close}
          title="¿Empezar de nuevo?"
          footer={
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[2fr_3fr]">
              <Button size="lg" icon={<X className="size-6 max-sm:hidden" aria-hidden />} disabled={pending} onClick={close}>
                Cancelar
              </Button>
              <Button size="lg" variant="danger" icon={<RotateCcw className="size-6 max-sm:hidden" aria-hidden />} loading={pending} onClick={() => void confirm()}>
                Empezar de nuevo
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            <p>Se olvidará todo lo que has cambiado en esta demo: ventas, merma, traspasos, precios y funciones.</p>
            <p lang="en" className="text-ink-muted">
              Everything you changed in this demo will be forgotten.
            </p>
            {error && <ErrorNotice error={error} />}
          </div>
        </Modal>
      )}
    </>
  );
}
