"use client";

import { CheckCheck } from "lucide-react";
import type { ReactNode } from "react";
import { displayShopName } from "@/components/pos/shop-display-name";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { OPEN_PUBLISHED_WINDOW_DAYS } from "@/lib/admin/drafts";
import { figure, int, keepTogether, kg } from "@/lib/admin/figures";
import { minus, PRICING_ISSUE_MESSAGES } from "@/lib/admin/pricing";
import { publishSentence, type PublishSummary } from "@/lib/admin/publish-summary";
import type { DraftLineDto } from "@/lib/admin/types";
import { useFeature, useFeatures } from "@/lib/features/client";
import { publishTitle, useScaleList } from "./useScaleList";
import { bigChangesSentence, reachSentence, SIGN_SENTENCE } from "@/lib/closing/price-words";
import { CRATE_WORDS, formatCount, formatInt, formatPercent, LOW_MARKUP_THRESHOLD_PERCENT } from "@/lib/money";
import type { Shop } from "@/lib/shops";
import { UNLOADING_SIGN_IN } from "./sign-in";
import { usePublish } from "./usePublish";

export interface PublishConfirmModalProps {
  summary: PublishSummary;
  /** The draft lines, to name the ones the server skips. */
  drafts: readonly DraftLineDto[];
  shops: readonly Shop[];
  onClose: () => void;
  /** Published: the parent closes the modal, shows `message` as a toast and keeps `changed` on screen. */
  onDone: (message: string, changed: string[]) => void;
}

/** What goes into the stock of each shop, by the average weight of a crate in each invoice. */
function IntakeTable({ summary, shops }: { summary: PublishSummary; shops: readonly Shop[] }) {
  const head = "h-9 text-sm font-semibold text-ink-muted";
  const cell = "h-9 border-t border-line text-right";
  const units = shops.some((s) => (summary.perShop[s.id].units ?? 0) > 0);
  return (
    <table className="num w-full border-separate border-spacing-0">
      <caption className="mb-1 text-left font-semibold">Entra en el stock de cada tienda</caption>
      <thead>
        <tr>
          <th scope="col" className={`${head} text-left`}>
            Tienda
          </th>
          <th scope="col" className={`${head} text-right`}>
            Productos
          </th>
          <th scope="col" className={`${head} text-right`}>
            Cajas
          </th>
          <th scope="col" className={`${head} text-right`}>
            Kilos, aprox.
          </th>
          {units && (
            <th scope="col" className={`${head} text-right`}>
              Unidades
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {shops.map((s) => {
          const intake = summary.perShop[s.id];
          return (
            <tr key={s.id}>
              <th scope="row" className="h-9 border-t border-line text-left font-semibold">
                {displayShopName(shops, s.id)}
              </th>
              <td className={cell}>{figure(intake.lines, int)}</td>
              <td className={cell}>{figure(intake.crates, int)}</td>
              <td className={cell}>{figure(intake.grams, kg)}</td>
              {units && <td className={cell}>{figure(intake.units ?? 0, int)}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** What deserves a look before publishing, in one notice. */
function Doubts({ summary, crateScanOn, windowDays }: { summary: PublishSummary; crateScanOn: boolean; windowDays: number | null }) {
  const doubts: Array<{ key: string; text: ReactNode }> = [];
  if (summary.unassigned.length > 0) {
    const crates = summary.unassigned.reduce((acc, u) => acc + u.crates, 0);
    doubts.push({
      key: "unassigned",
      text: (
        <>
          {formatCount(crates, CRATE_WORDS)} sin asignar a ninguna tienda: {summary.unassigned.map((u) => `${u.product_name} ${formatInt(u.crates)}`).join(", ")}.{" "}
          {crates === 1 ? "Sigue" : "Siguen"} en la furgoneta y no {crates === 1 ? "entra" : "entran"} ahora en el stock de ninguna tienda.{" "}
          {crateScanOn
            ? `Después de publicar podrás descargarlas con «Escanear cajas»${windowDays === null ? "" : ` durante ${formatInt(windowDays)} días`}.`
            : "Para descargarlas después, enciende «Escanear cajas» en Funciones."}
        </>
      ),
    });
  }
  if (summary.bigChanges.length > 0) doubts.push({ key: "big", text: bigChangesSentence(summary.bigChanges) });
  summary.endedOffers.forEach((text, i) => doubts.push({ key: `offer-${i}`, text }));
  if (summary.lowMarkup.length > 0) {
    doubts.push({
      key: "low",
      text: `Con un margen sobre coste por debajo del ${formatPercent(LOW_MARKUP_THRESHOLD_PERCENT)}: ${summary.lowMarkup.map((l) => `${l.product_name}, ${minus(formatPercent(l.markup))}`).join("; ")}.`,
    });
  }
  if (summary.rateDoubts.length > 0) {
    doubts.push({ key: "rate", text: `IVA por comprobar: ${summary.rateDoubts.map((r) => r.words).join("; ")}.` });
  }
  if (summary.needsReview.length > 0) {
    doubts.push({ key: "review", text: `Revisa estos antes de publicar: ${summary.needsReview.map((n) => n.product_name).join(", ")}.` });
  }
  if (doubts.length === 0) return null;
  return (
    <Notice tone="warn">
      <ul className="num flex flex-col gap-2">
        {doubts.map((d) => (
          <li key={d.key}>{typeof d.text === "string" ? keepTogether(d.text) : d.text}</li>
        ))}
      </ul>
    </Notice>
  );
}

/** What "Publicar en las 3 tiendas" will do: what enters each shop, what changes and what to look at first. "Publicar" runs it. */
export function PublishConfirmModal({ summary, drafts, shops, onClose, onDone }: PublishConfirmModalProps) {
  const { publish, pending, error } = usePublish(drafts, useScaleList(shops));
  const offers = useFeature("offers");
  const crateScanOn = useFeature("crate_scan");
  const on = useFeatures();
  const scaleList = useScaleList(shops);
  // Without the list of leftovers, crates can be unloaded for a few days only.
  const windowDays = useFeature("purchase_check") ? null : OPEN_PUBLISHED_WINDOW_DAYS;

  const confirm = async () => {
    if (!summary.canPublish) return;
    const done = await publish(summary.items);
    if (done !== null) onDone(done.message, done.changed);
  };

  return (
    <Modal
      open
      size="lg"
      dismissible={!pending}
      onClose={onClose}
      title={publishTitle(scaleList)}
      footer={
        <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-end">
          <Button size="lg" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" size="lg" icon={<CheckCheck className="size-6" aria-hidden />} loading={pending} disabled={!summary.canPublish} onClick={confirm}>
            Publicar
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        {error && <ErrorNotice title="No se ha publicado nada" error={error} signInHref={UNLOADING_SIGN_IN} />}

        {summary.blocked.length > 0 && (
          <Notice tone="error" title={summary.blocked.some((b) => b.issues.includes("IVA_MISSING")) ? "No se puede publicar todavía" : "No se puede publicar: corrige estos precios"}>
            <ul className="mt-1 list-disc pl-5">
              {summary.blocked.map((b) => (
                <li key={b.invoice_line_id}>
                  <span className="font-semibold">{b.product_name}</span>: {b.issues.map((i) => PRICING_ISSUE_MESSAGES[i]).join(" ")}
                </li>
              ))}
            </ul>
          </Notice>
        )}

        <IntakeTable summary={summary} shops={shops} />
        <p className="num">
          <span className="font-semibold">{publishSentence(summary, offers)}</span>{" "}
          {reachSentence(
            shops.map((s) => ({ id: s.id, till: on("till", s.id) })),
            `Los precios${offers ? ", las ofertas" : ""} y las fotos nuevas salen`,
            scaleList,
            summary.priceChanges + summary.newProducts,
          )}
          {summary.priceChanges > 0 && ` ${SIGN_SENTENCE}`}
        </p>
        <Doubts summary={summary} crateScanOn={crateScanOn} windowDays={windowDays} />
      </div>
    </Modal>
  );
}
