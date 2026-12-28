"use client";

import { Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { OPEN_PUBLISHED_WINDOW_DAYS } from "@/lib/admin/drafts";
import { PRICING_ISSUE_MESSAGES } from "@/lib/admin/pricing";
import type { PublishSummary } from "@/lib/admin/publish-summary";
import type { DraftLineDto } from "@/lib/admin/types";
import { useFeature } from "@/lib/features/client";
import { CRATE_WORDS, formatCount, formatInt, formatPercent, formatStockKg, LOW_MARKUP_THRESHOLD_PERCENT } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { UNLOADING_SIGN_IN } from "./sign-in";
import { usePublish } from "./usePublish";

export interface PublishConfirmModalProps {
  summary: PublishSummary;
  /** The draft lines, to name the ones the server skips. */
  drafts: readonly DraftLineDto[];
  shops: readonly Shop[];
  onClose: () => void;
  /** Published: the parent closes the modal and shows `message` as a toast. */
  onDone: (message: string) => void;
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-card border border-line bg-canvas p-3 text-center">
      <p className="num cartel text-2xl">{formatInt(value)}</p>
      <p className="text-sm font-semibold text-ink-muted">{label}</p>
    </div>
  );
}

/** What "Publicar en las 3 tiendas" will do, per shop, with warnings and blockers; "Publicar" runs it. */
export function PublishConfirmModal({ summary, drafts, shops, onClose, onDone }: PublishConfirmModalProps) {
  const { publish, pending, error } = usePublish(drafts);
  const offers = useFeature("offers");
  const crateScanOn = useFeature("crate_scan");

  const confirm = async () => {
    if (!summary.canPublish) return;
    const message = await publish(summary.items);
    if (message !== null) onDone(message);
  };

  return (
    <Modal
      open
      size="lg"
      dismissible={!pending}
      onClose={onClose}
      title="Publicar en las 3 tiendas"
      footer={
        <div className="grid grid-cols-2 gap-3">
          <Button variant="secondary" size="lg" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" size="lg" icon={<Send className="size-6" aria-hidden />} loading={pending} disabled={!summary.canPublish} onClick={confirm}>
            Publicar
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        {error && <ErrorNotice title="No se ha publicado nada" error={error} signInHref={UNLOADING_SIGN_IN} />}

        {summary.blocked.length > 0 && (
          <Notice tone="error" title="No se puede publicar: corrige estos precios">
            <ul className="mt-1 list-disc pl-5">
              {summary.blocked.map((b) => (
                <li key={b.invoice_line_id}>
                  <span className="font-semibold">{b.product_name}</span>: {b.issues.map((i) => PRICING_ISSUE_MESSAGES[i]).join(" ")}
                </li>
              ))}
            </ul>
          </Notice>
        )}

        <section aria-labelledby="publish-intake" className="flex flex-col gap-2">
          <h3 id="publish-intake" className="text-base font-bold">
            Entra en el inventario de cada tienda
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {shops.map((s) => {
              const intake = summary.perShop[s.id];
              return (
                <div key={s.id} className="flex items-center justify-between gap-3 rounded-card border border-line p-3 sm:flex-col sm:items-start sm:justify-start">
                  <p className="font-bold">{s.name}</p>
                  {intake.crates === 0 ? (
                    <p className="text-lg text-ink-muted">Nada</p>
                  ) : (
                    <p className="text-right sm:text-left">
                      <span className="num cartel block text-2xl">{formatStockKg(intake.grams)}</span>
                      <span className="num block text-sm text-ink-muted">
                        {formatCount(intake.crates, CRATE_WORDS)} de {formatCount(intake.lines, { one: "producto", other: "productos" })}
                      </span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-sm text-ink-muted">Kilos estimados según el peso medio por caja de cada factura.</p>
        </section>

        <div className="grid grid-cols-3 gap-2">
          <Stat value={summary.priceChanges} label="precios que cambian" />
          <Stat value={summary.newProducts} label="productos nuevos" />
          {offers && <Stat value={summary.promoCount} label="en OFERTA" />}
        </div>

        {summary.unassigned.length > 0 && (
          <Notice tone="warn" title="Cajas sin asignar a ninguna tienda">
            Siguen en la furgoneta y no entran ahora en ningún inventario.{" "}
            {crateScanOn ? (
              <>
                Después de publicar podrás descargarlas con «Escanear cajas» durante <span className="num">{formatInt(OPEN_PUBLISHED_WINDOW_DAYS)}</span> días:
                entrarán al momento en el inventario de esa tienda.
              </>
            ) : (
              "Para descargarlas después, enciende «Escanear cajas» en Funciones."
            )}
            <ul className="mt-1 list-disc pl-5">
              {summary.unassigned.map((u) => (
                <li key={u.invoice_line_id}>
                  {u.product_name}: <span className="num font-bold">{formatCount(u.crates, CRATE_WORDS)}</span>
                </li>
              ))}
            </ul>
          </Notice>
        )}

        {summary.lowMarkup.length > 0 && (
          <Notice tone="warn" title={`Margen sobre coste por debajo del ${formatPercent(LOW_MARKUP_THRESHOLD_PERCENT)}`}>
            Calculado sobre el coste con IVA + recargo.
            <ul className="mt-1 list-disc pl-5">
              {summary.lowMarkup.map((l) => (
                <li key={l.invoice_line_id}>
                  {l.product_name}: <span className="num font-bold text-alert-ink">{formatPercent(l.markup)}</span>
                </li>
              ))}
            </ul>
          </Notice>
        )}

        {summary.needsReview.length > 0 && (
          <Notice tone="warn" title="Marcados para revisar por la IA">
            {summary.needsReview.map((n) => n.product_name).join(", ")}
          </Notice>
        )}

        {summary.canPublish && (
          <Notice tone="info">
            Se publicarán <span className="num font-bold">{formatCount(summary.items.length, { one: "producto", other: "productos" })}</span>: precios
            {offers ? ", OFERTA" : ""} y fotos nuevas aparecerán al momento en las 3 tiendas.
          </Notice>
        )}
      </div>
    </Modal>
  );
}
