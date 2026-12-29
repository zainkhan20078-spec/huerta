"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Modal } from "@/components/ui/Modal";
import { cn } from "@/lib/cn";
import type { Product } from "@/lib/contracts";
import { useFeature } from "@/lib/features/client";
import { saleTabsFor, type SaleTab } from "./sale-tabs";

const ARROWS: Partial<Record<string, 1 | -1>> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

const PART =
  "flex min-h-16 min-w-0 select-none items-center justify-center px-1 text-center text-base leading-5 font-semibold transition-transform duration-75 focus-visible:-outline-offset-4 active:scale-[0.98] @[46rem]:min-w-16 @[46rem]:flex-auto @[46rem]:px-2 @[46rem]:text-lg low:min-w-16 low:flex-none low:px-3";

/** How far the last tab reaches over the places left empty in the two-row layout. */
const LAST_SPAN: Partial<Record<number, string>> = { 1: "@max-[46rem]:col-span-2", 2: "@max-[46rem]:col-span-3" };
/** Nine places stand five over four, on twenty columns; the same for the last tab there. */
const OF_FIVE = "@max-[46rem]:col-span-4";
const OF_FOUR = "@max-[46rem]:col-span-5";
const LAST_SPAN_OF_NINE: Partial<Record<number, string>> = { 0: OF_FOUR, 1: "@max-[46rem]:col-span-10" };

/** A letter or "A–Z": a square key of at least 64 px. */
const LETTER_KEY =
  "min-h-16 min-w-16 select-none rounded-key border border-line bg-surface text-lg font-semibold text-ink shadow-key transition-transform duration-75 active:scale-[0.98] active:shadow-none";

/**
 * The till's tabs as one joined chooser: one row beside the ticket on wide screens, two rows of
 * four on narrow ones (no sideways scroll). Every tap, the selected tab included, reports the
 * tab, so it also goes back to the top of the list. With a long list, "A–Z" (the eighth place)
 * opens the letters it has; without it the last tab fills the row. In a low window: one row that
 * scrolls sideways, after whatever `lead` puts before it.
 */
export function SaleTabBar({ value, products, onChange, letters, onJump, lead }: {
  value: SaleTab;
  /** The catalogue: with packaged goods in it there is a tab for them. */
  products: readonly Product[];
  onChange: (tab: SaleTab) => void;
  /** The letters of a long list, null for a short one (its place stays); leave out for no jump at all. */
  letters?: readonly string[] | null;
  onJump?: (letter: string) => void;
  /** Keys sharing the row in a low window (ShortScreenWeights). */
  lead?: ReactNode;
}) {
  const [choosing, setChoosing] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const offers = useFeature("offers");
  const tabs = saleTabsFor(products, offers);
  // Two rows of four hold eight places, "A–Z" one of them; one more and they stand five over four.
  const nine = tabs.length + (letters === undefined ? 0 : 1) > 8;
  // The places after the tabs, one of them taken by "A–Z" when it shows.
  const spare = (nine ? 9 : 8) - tabs.length - (letters ? 1 : 0);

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
    <div className="@container low:[container-type:normal]">
      {/* The padding keeps focus rings and key edges inside the sideways scroll. */}
      <div className="relative @[46rem]:flex @[46rem]:gap-2 low:-m-1 low:flex low:gap-2 low:overflow-x-auto low:p-1">
        {lead}
        <div
          ref={group}
          role="radiogroup"
          aria-label="Categoría"
          onKeyDown={onKeyDown}
          className={cn("grid gap-px overflow-hidden rounded-key border border-line bg-line @[46rem]:flex @[46rem]:min-w-0 @[46rem]:flex-1 low:flex low:shrink-0", nine ? "grid-cols-20" : "grid-cols-4")}
        >
          {tabs.map((t, i) => {
            const selected = t.value === value;
            return (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange(t.value)}
                className={cn(PART, nine && (i < 5 ? OF_FIVE : OF_FOUR), i === tabs.length - 1 && (nine ? LAST_SPAN_OF_NINE : LAST_SPAN)[spare], selected ? "bg-ink text-white focus-visible:outline-white" : "bg-surface text-ink active:bg-canvas")}
              >
                {t.label}
              </button>
            );
          })}
          {/* The eighth place lies under the "A–Z" key. */}
          {letters && <span aria-hidden className={cn("bg-surface @[46rem]:hidden low:hidden", nine && "col-span-5")} />}
        </div>
        {letters !== undefined && (
          <button
            type="button"
            // What is seen first (WCAG 2.5.3).
            aria-label="A–Z: ir a una letra"
            aria-haspopup="dialog"
            onClick={() => setChoosing(true)}
            className={cn(LETTER_KEY, "absolute right-0 bottom-0 w-[calc(25%-1px)] @[46rem]:static @[46rem]:w-18 low:static low:w-18 low:shrink-0", letters === null && "invisible low:hidden")}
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
