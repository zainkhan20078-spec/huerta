"use client";

import { ListPlus, PencilLine } from "lucide-react";
import { InEnglish } from "@/components/demo/InEnglish";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Modal } from "@/components/ui/Modal";
import { loginHref } from "@/lib/auth/login-href";
import { DAY_CLOSE_PATH } from "@/lib/day-close/day";
import type { EveningStep, ShopEvening } from "@/lib/day-close/shop-evening";
import { formatLongDayEs } from "@/lib/time";
import { drawerDay as DrawerDay } from "./drawer-day";
import { EveningNotes } from "./EveningNotes";

function Step({ step, evening, signInHref }: { step: EveningStep; evening: ShopEvening; signInHref: string }) {
  return (
    <section aria-label={step.title} className="border-t border-line py-2 first:border-t-0">
      <div className="flex min-h-16 items-center justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold">{step.title}</h3>
          {(step.figure || step.word) && (
            <p className="num text-ink-muted">
              {step.figure && <span className="font-semibold text-ink">{step.figure}</span>} {step.word !== "Hecho" && step.word}
            </p>
          )}
        </div>
        {step.key && (
          <ButtonLink href={step.key.href} icon={<PencilLine className="size-6" aria-hidden />} aria-label={`${step.key.label}: ${step.title}`} className="shrink-0">
            {step.key.label}
          </ButtonLink>
        )}
      </div>
      {step.extra && (
        <div className="pb-2">
          <ButtonLink href={step.extra.href} icon={<ListPlus className="size-6" aria-hidden />}>
            {step.extra.label}
          </ButtonLink>
        </div>
      )}
      {step.id === "cash_count" && DrawerDay && evening.drawer && <DrawerDay shopId={evening.shopId} day={evening.day} drawer={evening.drawer} />}
      {step.notes.length > 0 && <EveningNotes notes={step.notes} signInHref={signInHref} />}
    </section>
  );
}

/** One shop's evening: when it closed, and what was entered in each step. */
export function ShopEveningDialog({ evening, onClose }: { evening: ShopEvening; onClose: () => void }) {
  return (
    <Modal open size="lg" onClose={onClose} title={`${evening.name}, ${formatLongDayEs(evening.day)}`}>
      <p className="num text-lg font-semibold">{evening.closed}</p>
      <InEnglish>How this shop closed. Anything can be changed or taken back.</InEnglish>
      <div className="mt-2">
        {evening.steps.map((step) => (
          <Step key={step.id} step={step} evening={evening} signInHref={loginHref(`${DAY_CLOSE_PATH}?dia=${evening.day}`)} />
        ))}
      </div>
    </Modal>
  );
}
