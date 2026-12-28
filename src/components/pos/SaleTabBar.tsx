"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/cn";
import { useFeature } from "@/lib/features/client";
import { SALE_TABS, type SaleTab } from "./sale-tabs";

const ARROWS: Partial<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

const PART =
  "flex min-h-16 min-w-0 select-none items-center justify-center px-1 text-center text-base leading-5 font-semibold transition-transform duration-75 focus-visible:-outline-offset-4 active:scale-[0.98] @[46rem]:flex-auto @[46rem]:px-2 @[46rem]:text-lg";

/** A letter or "A–Z": a square key of at least 64 px. */
const LETTER_KEY =
  "min-h-16 min-w-16 select-none rounded-key border border-line bg-surface text-lg font-semibold text-ink shadow-key transition-transform duration-75 active:scale-[0.98] active:shadow-none";

/**
 * The till's tabs as one joined chooser: one row beside the ticket on wide screens, two rows of
 * four on narrow ones (no sideways scroll). Every tap, the selected tab included, reports the
 * tab, so it also goes back to the top of the list. With a long list, "A–Z" (the eighth place)
 * opens the letters it has.
 */
export function SaleTabBar({ value, onChange, letters, onJump }: {
  value: SaleTab;
  onChange: (tab: SaleTab) => void;
  /** The letters of a long list, null for a short one (its place stays); leave out for no jump at all. */
  letters?: readonly string[] | null;
  onJump?: (letter: string) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const offers = useFeature("offers");
  const tabs = SALE_TABS.filter((t) => offers || t.value !== "Ofertas");

  // The ARIA radio group pattern: one tab stop, arrows move and choose.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = ARROWS[e.key];
    if (!step) return;
    e.preventDefault();
    const index = (tabs.findIndex((t) => t.value === value) + step + tabs.length) % tabs.length;
    onChange(tabs[index].value);
    group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]?.focus();
  };

  return (
    <div className="@container">
      <div className="relative @[46rem]:flex @[46rem]:gap-2">
        <div
          ref={group}
          role="radiogroup"
          aria-label="Categoría"
          onKeyDown={onKeyDown}
          className="grid grid-cols-4 gap-px overflow-hidden rounded-key border border-line bg-line @[46rem]:flex @[46rem]:min-w-0 @[46rem]:flex-1"
        >
          {tabs.map((t) => {
            const selected = t.value === value;
            return (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange(t.value)}
                className={cn(PART, selected ? "bg-ink text-white focus-visible:outline-white" : "bg-surface text-ink active:bg-canvas")}
              >
                {t.label}
              </button>
            );
          })}
          {/* The places left of the two-row layout: the eighth is under the A–Z key. */}
          {Array.from({ length: 8 - tabs.length }, (_, i) => (
            <span key={i} aria-hidden className="bg-surface @[46rem]:hidden" />
          ))}
        </div>
        {letters !== undefined && (
          <button
            type="button"
            aria-label="Ir a una letra"
            aria-haspopup="dialog"
            onClick={() => setChoosing(true)}
            className={cn(LETTER_KEY, "absolute right-0 bottom-0 w-[calc(25%-1px)] @[46rem]:static @[46rem]:w-18", letters === null && "invisible")}
          >
            A–Z
          </button>
        )}
      </div>

      <Modal open={choosing && Boolean(letters)} onClose={() => setChoosing(false)} title="Ir a una letra">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(4rem,1fr))] gap-2">
          {letters?.map((letter) => (
            <button
              key={letter}
              type="button"
              className={LETTER_KEY}
              onClick={() => {
                setChoosing(false);
                onJump?.(letter);
              }}
            >
              {letter}
            </button>
          ))}
        </div>
      </Modal>
    </div>
  );
}
