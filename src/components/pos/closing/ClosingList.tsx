"use client";

import { ChevronRight, TriangleAlert } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { cn } from "@/lib/cn";
import { AFTER_LAST_SALE, stepWord, wasteWord, type Evening, type StepState } from "@/lib/closing/status";
import type { ClosingDay } from "@/lib/closing/types";
import { STEP_WORDS } from "@/lib/closing/words";
import type { WasteLine } from "@/lib/closing/waste";
import { useFeatures } from "@/lib/features/client";
import { WasteList } from "../waste/WasteList";
import { cashDoor } from "./cash/door";
import type { ClosingPart } from "./closing-step";
import { RowGroup } from "./frame";
import { PACKAGED_ROW, WASTE_ROW } from "./steps";

/** A saved step stays green for a second when the list comes back. */
function light(element: HTMLElement | null): void {
  const soft = "var(--color-primary-soft)";
  element?.animate?.([{ backgroundColor: soft, offset: 0 }, { backgroundColor: soft, offset: 0.75 }], { duration: 1000 });
}

interface RowProps {
  title: string;
  what: string;
  english?: string;
  figure: string | null;
  word?: string;
  tone?: "warn" | "alert";
  lit?: boolean;
  /** Left out for a row that only tells. */
  onPress?: () => void;
}

function Row({ title, what, english, figure, word, tone, lit = false, onPress }: RowProps) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (lit) light(row.current);
  }, [lit]);
  const state = (
    <span className={cn("flex items-center gap-2 text-right", tone === "alert" && "text-alert-ink", tone === "warn" && "text-warn-ink")}>
      {tone && <TriangleAlert className="size-5 shrink-0" aria-hidden />}
      <span className="num">
        {figure && <span className={cn("block text-lg font-semibold", tone && "text-ink")}>{figure}</span>}
        {word && <span className={cn("block", tone ? "font-semibold" : "text-ink-muted")}>{word}</span>}
      </span>
    </span>
  );
  const words = (
    <>
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-lg font-semibold">{title}</span>
        <span className="num block text-ink-muted">{what}</span>
        {english && (
          <InEnglish as="span" className="block">
            {english}
          </InEnglish>
        )}
      </span>
      {state}
      {onPress ? <ChevronRight className="size-6 shrink-0 text-ink-muted" aria-hidden /> : <span className="w-6 shrink-0" />}
    </>
  );
  const box = "flex min-h-18 w-full items-center gap-3 py-2 pr-2 pl-4";
  return (
    <div ref={row} className="first:rounded-t-card last:rounded-b-card">
      {onPress ? (
        <button type="button" onClick={onPress} className={cn(box, "select-none rounded-[inherit] focus-visible:-outline-offset-4 active:bg-canvas")}>
          {words}
        </button>
      ) : (
        <div className={box}>{words}</div>
      )}
    </div>
  );
}

export interface ClosingListProps {
  day: ClosingDay;
  evening: Evening;
  current: boolean;
  /** The step just saved. */
  lit: ClosingPart | null;
  /** null: the shop has closed, and the rows only tell. */
  onOpen: ((part: ClosingPart) => void) | null;
  /** The packaged goods and how many of them this tablet has counted today; null where there are none: then the closing has no word of them (IJ.md 6, test 23). */
  packaged: { total: number; counted: number } | null;
  /** The till's own waste screen, while the closing has none; null where it cannot be opened. */
  onWaste: (() => void) | null;
  onMoney: (() => void) | null;
  /** What that day has thrown away, under the row "Merma". */
  thrown: { lines: readonly WasteLine[]; nameOf: (productId: string) => string; actor: "staff" | "owner" };
  /** Above the rows: other days, notices. */
  children?: ReactNode;
}

/** The left side of "Cerrar tienda": what there is to do before the door shuts, and after the last sale. */
export function ClosingList({ day, evening, current, lit, onOpen, packaged: goods, onWaste, onMoney, thrown, children }: ClosingListProps) {
  const on = useFeatures();
  const step = (s: StepState) => (
    <Row
      key={s.id}
      title={STEP_WORDS[s.id].title}
      what={STEP_WORDS[s.id].what(day)}
      english={STEP_WORDS[s.id].english}
      figure={s.figure}
      word={stepWord(s)}
      tone={s.trouble === "refused" ? "alert" : s.trouble === "question" ? "warn" : undefined}
      lit={lit === s.id}
      onPress={onOpen && !s.owners ? () => onOpen(s.id) : undefined}
    />
  );
  const before = evening.steps.filter((s) => !AFTER_LAST_SALE.includes(s.id));
  const after = evening.steps.filter((s) => AFTER_LAST_SALE.includes(s.id));
  const waste = on("waste");
  const packaged = PACKAGED_ROW !== null && goods !== null && on(PACKAGED_ROW.feature) ? PACKAGED_ROW : null;
  // Never one of the steps that are missing (IJ.md 6), so its row never says "Sin hacer" or "A medias" beside "Faltan N pasos".
  // Today's shelf says nothing about an earlier evening.
  const countedWord = goods === null || !current ? undefined : goods.counted < goods.total ? "Opcional" : "Hecho";
  // What is thrown away now is today's: an earlier day only shows what it had.
  const openWaste = !onOpen || !current ? undefined : WASTE_ROW ? () => onOpen("waste") : (onWaste ?? undefined);
  return (
    <>
      {children}
      {(waste || before.length > 0 || packaged) && (
        <RowGroup title="Antes de cerrar la puerta">
          {waste && <Row title="Merma" what="Lo que se tira" english="What is thrown away" figure={wasteWord(day)} lit={lit === "waste"} onPress={openWaste} />}
          {waste && thrown.lines.length > 0 && (
            <div className="px-4 py-2">
              <WasteList {...thrown} />
            </div>
          )}
          {before.map(step)}
          {packaged && <Row title={packaged.title} what={packaged.what} figure={current && goods !== null && goods.counted > 0 ? `${goods.counted} de ${goods.total}` : packaged.figure(day)} word={countedWord} lit={lit === "packaged"} onPress={onOpen ? () => onOpen("packaged") : undefined} />}
        </RowGroup>
      )}
      {after.length > 0 && <RowGroup title="Después de la última venta">{after.map(step)}</RowGroup>}
      {/* On wide screens it is a key of the till's header. */}
      {cashDoor && onMoney && on(cashDoor.feature) && (
        <div className="sm:hidden">
          <RowGroup title="Durante el día">
            <Row title={cashDoor.label} what={cashDoor.what} figure={null} onPress={onMoney} />
          </RowGroup>
        </div>
      )}
    </>
  );
}
