"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { setUsualOrder } from "@/app/admin/compra/actions";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { useMutation } from "@/hooks/useMutation";
import { CRATE_WORDS, formatCount, formatInt } from "@/lib/money";
import { weekdaysOf } from "@/lib/purchase/order";
import type { PurchaseRow, PurchaseView } from "@/lib/purchase/types";
import { weekdayOf, WEEKDAY_NAMES_ES } from "@/lib/time";

/** "Pedido habitual del martes: 9 cajas", with the key that sets it by hand. */
export function UsualLine({ row, view }: { row: PurchaseRow; view: PurchaseView }) {
  const [open, setOpen] = useState(false);
  const weekday = WEEKDAY_NAMES_ES[weekdayOf(view.day)];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
      <p className="text-sm text-ink-muted">{row.usualCrates === null ? "Sin pedido habitual" : `Pedido habitual del ${weekday}: ${formatCount(row.usualCrates, CRATE_WORDS)}`}</p>
      <Button size="md" aria-label={`Cambiar el pedido habitual del ${weekday} de ${row.name}`} onClick={() => setOpen(true)}>
        Cambiar
      </Button>
      {open && <UsualModal row={row} view={view} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** The usual order of a weekday by hand: it holds for every such day; what he wrote for this order does not move. */
function UsualModal({ row, view, onClose }: { row: PurchaseRow; view: PurchaseView; onClose: () => void }) {
  const router = useRouter();
  const weekday = weekdayOf(view.day);
  const usual = row.own?.usual ?? null;
  const byHand = row.own?.byHand ?? null;
  const [crates, setCrates] = useState(byHand ?? row.usualCrates ?? usual?.average ?? 0);
  const { run, pending, error } = useMutation(setUsualOrder);
  const save = async (value: number | null) => {
    const outcome = await run({ product_id: row.id, weekday, crates: value });
    if (!outcome.ok) return;
    router.refresh();
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      dismissible={!pending}
      title={`Pedido habitual del ${WEEKDAY_NAMES_ES[weekday]}: ${row.name}`}
      footer={
        <div className="flex flex-wrap justify-end gap-3">
          {byHand !== null && (
            <Button size="lg" disabled={pending} onClick={() => void save(null)}>
              Usar la media
            </Button>
          )}
          <Button size="lg" variant="primary" loading={pending} onClick={() => (byHand === null && crates === row.usualCrates ? onClose() : void save(crates))}>
            Listo
          </Button>
        </div>
      }
    >
      <div className="num flex flex-col items-start gap-3">
        <NumberStepper label={`Cajas del pedido habitual del ${WEEKDAY_NAMES_ES[weekday]}`} value={crates} max={10_000} unit={CRATE_WORDS} size="lg" onChange={setCrates} />
        <p>Vale para todos los {weekdaysOf(view.day)}.</p>
        <p className="text-ink-muted">{usual ? `De media compras ${formatInt(usual.average)}, ${usual.bought} de ${usual.of} ${weekdaysOf(view.day)}.` : `No hay compras de ${weekdaysOf(view.day)} apuntadas.`}</p>
        {error && <ErrorNotice error={error} />}
      </div>
    </Modal>
  );
}

/** "De vez en cuando": bought on fewer than half of these weekdays, so not in the order. */
export function NowAndThen({ view, onOpen }: { view: PurchaseView; onOpen: (row: PurchaseRow) => void }) {
  const rows = view.rows.filter((r) => r.own?.usual?.crates === null && r.own.byHand === null && r.crates === 0).sort((a, b) => a.name.localeCompare(b.name, "es"));
  if (rows.length === 0) return null;
  return (
    <section aria-label="De vez en cuando" className="num mt-4 max-w-[40rem]">
      <h2 className="font-bold">De vez en cuando</h2>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r)} className="flex min-h-16 w-full items-center justify-between gap-3 text-left focus-visible:-outline-offset-4">
              <span className="font-semibold">{r.name}</span>
              <span className="shrink-0 text-ink-muted">
                {formatCount(r.own!.usual!.average, CRATE_WORDS)}, {r.own!.usual!.bought} de {r.own!.usual!.of} {weekdaysOf(view.day)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
