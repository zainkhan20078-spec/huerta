"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { OrderState } from "@/lib/purchase/types";

/** "Dejar el pedido así" and, once something is his, "Quitar mis cantidades", which asks first. */
export function OrderKeys({ order, onKeep, onRemove }: { order: OrderState; onKeep: () => void; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!order.writing) return null;
  return (
    <>
      {order.mine > 0 && (
        <Button size="lg" onClick={() => setAsking(true)}>
          Quitar mis cantidades
        </Button>
      )}
      {!order.allMine && (
        <Button size="lg" variant="primary" onClick={onKeep}>
          Dejar el pedido así
        </Button>
      )}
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
