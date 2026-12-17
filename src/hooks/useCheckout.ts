"use client";

import { useCallback, useRef, useState } from "react";
import { playErrorTone } from "@/lib/audio/chime";
import { RecordSaleRequestSchema, type PaymentMethod, type ShopId } from "@/lib/contracts";
import { log } from "@/lib/log";
import { getDeviceId, randomUuid } from "@/lib/pos/device";
import { ticketTotal, toRecordSaleRequest, type TicketLine } from "@/lib/pos/ticket";
import type { SaleQueueApi } from "./useSaleQueue";
import { useTransient } from "./useTransient";

/** What one "Cobrar" did: the lines it charged leave the ticket, nothing else does. */
export type CheckoutResult = { charged: true; lineIds: readonly string[] } | { charged: false };

export interface Checkout {
  /** "Cobrar": stores the sale on this device (never waits for the network), then starts delivery. */
  charge: (lines: readonly TicketLine[], payment: PaymentMethod) => Promise<CheckoutResult>;
  checkingOut: boolean;
  /** Why the ticket was kept (Spanish), or null. */
  error: string | null;
  clearError: () => void;
  /** Amount of the sale just charged, shown for a few seconds where the lines were. */
  paidAmount: number | null;
}

/** The till's checkout (spec §S6.3): the sale is durable on the device before the ticket clears. */
export function useCheckout(queue: Pick<SaleQueueApi, "enqueue" | "flush">, shopId: ShopId): Checkout {
  const [checkingOut, setCheckingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paidAmount, showPaid] = useTransient<number>(6_000);
  // Guards a double tap on "Cobrar" that lands before React re-renders the disabled button.
  const inFlight = useRef(false);
  const clearError = useCallback(() => setError(null), []);

  const charge = async (lines: readonly TicketLine[], payment: PaymentMethod): Promise<CheckoutResult> => {
    if (inFlight.current || lines.length === 0) return { charged: false };
    const request = toRecordSaleRequest({ lines, shopId, paymentMethod: payment, saleId: randomUuid(), soldAt: new Date().toISOString(), deviceId: getDeviceId() });
    const parsed = RecordSaleRequestSchema.safeParse(request);
    if (!parsed.success) {
      playErrorTone();
      setError("El ticket no es válido. Revisa las líneas.");
      return { charged: false };
    }

    inFlight.current = true;
    setCheckingOut(true);
    try {
      await queue.enqueue(parsed.data);
    } catch (err) {
      log.warn("pos.checkout.store_failed", {}, err);
      playErrorTone();
      setError("No se pudo guardar la venta en este dispositivo. El ticket NO se ha cobrado: inténtalo de nuevo.");
      return { charged: false };
    } finally {
      inFlight.current = false;
      setCheckingOut(false);
    }

    setError(null);
    showPaid(ticketTotal(lines));
    void queue.flush();
    // Product taps stay enabled while the sale is stored: lines weighed meanwhile stay on the ticket.
    return { charged: true, lineIds: lines.map((l) => l.line_id) };
  };

  return { charge, checkingOut, error, clearError, paidAmount };
}
