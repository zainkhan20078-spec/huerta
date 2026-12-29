"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { OrderState } from "@/lib/purchase/types";

/** "Dejar el pedido así": the green key. Grey once every figure is his; it stays, so that nothing moves. */
export function KeepKey({ order, onKeep }: { order: OrderState; onKeep: () => void }) {
  if (!order.writing) return null;
  return (
    <Button size="lg" variant="primary" disabled={order.allMine} onClick={onKeep}>
      Dejar el pedido así
    </Button>
  );
}

/** "Quitar mis cantidades", which asks first; under the list, away from the green key. */
export function RemoveKey({ order, onRemove }: { order: OrderState; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!order.writing || order.mine === 0) return null;
  return (
    <>
      <Button size="lg" onClick={() => setAsking(true)}>
        Quitar mis cantidades
      </Button>
      {asking && (
        <Modal
          open
          onClose={() => setAsking(false)}
          title="¿Quitar tus cantidades?"
          footer={
            <div className="flex flex-wrap justify-end gap-3">
              <Button size="lg" onClick={() => setAsking(false)}>
                Cancelar
              </Button>
              <Button
                size="lg"
                variant="danger"
                onClick={() => {
                  onRemove();
                  setAsking(false);
                }}
              >
                Quitar mis cantidades
              </Button>
            </div>
          }
        >
          <p>Vuelven las calculadas.</p>
        </Modal>
      )}
    </>
  );
}
