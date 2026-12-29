"use client";

import { createContext, useContext, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { useDeaf } from "@/hooks/useDeaf";
import { cn } from "@/lib/cn";

/**
 * All a step of "Cerrar tienda" draws with. Left you choose, right you act: the one green key lies where "Cobrar"
 * lies, to the pixel, in both forms. The header above it is the shell's.
 *
 * Two columns, for typing and choosing:
 *   <StepFrame act={<ActColumn figure={…} action={…}><NumberPad …/></ActColumn>}>rows</StepFrame>
 * One wide column, for rows with keys of their own:
 *   <StepFrame foot={{ quiet: [{ label: "Contar otro", onPress }], action: { label: "Listo", onPress } }}>rows</StepFrame>
 */

export interface FrameKey {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}

export interface FrameAction {
  /** Verb and object, with its figure: "Apuntar 592,40 €". Its meaning never changes while the step is open. */
  label: string;
  /** A second line on the key: "de Tomate Daniela". */
  detail?: string;
  /** Why the key is grey, said beside it: "Falta: el dinero contado". */
  waitsFor?: string | null;
  onPress: () => void;
  /** On its way: the key turns and cannot be pressed again. */
  busy?: boolean;
}

/**
 * What the shell tells the frame. `storing`: until the tablet has an entry the green key hears nothing, however slow
 * that is. `notice`: what could not be stored, over the rows, so that the pad stays where it is.
 */
export const FrameContext = createContext<{ storing: () => boolean; notice: ReactNode }>({ storing: () => false, notice: null });

/** `screen`: another one in the same place (a result after the pad) makes the key deaf for a moment again. */
function GreenKey({ action, screen, className }: { action: FrameAction; screen?: string; className?: string }) {
  const awake = useDeaf(screen);
  const { storing } = useContext(FrameContext);
  const press = () => {
    if (!storing()) action.onPress();
  };
  return (
    <Button variant="primary" size="xl" fullWidth disabled={Boolean(action.waitsFor)} loading={action.busy} className={cn("num compact:min-h-16 compact:px-3", className)} onClick={awake(press)} data-green-key>
      <span className="flex flex-col leading-tight">
        <span>{action.label}</span>
        {action.detail && <span className="text-lg hyphens-auto">{action.detail}</span>}
      </span>
    </Button>
  );
}

function Reason({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="num font-semibold text-ink-muted empty:hidden">
      {children}
    </p>
  );
}

export interface StepFrameProps {
  children: ReactNode;
  /** Two columns: what stands on the right, an <ActColumn>. */
  act?: ReactNode;
  /** One wide column: the bar under it, with up to two white keys and the green one. */
  foot?: { quiet?: readonly FrameKey[]; action: FrameAction };
  /** Tiles, which use the whole width; rows of amounts stop at 640 px. */
  wide?: boolean;
}

export function StepFrame({ children, act, foot, wide = foot !== undefined }: StepFrameProps) {
  const { notice } = useContext(FrameContext);
  const left = (
    <div className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 max-sm:px-3 max-sm:py-3 lg:px-6 short:overflow-visible">
      <div className={cn("flex min-h-full flex-col gap-4", !wide && "max-w-[40rem]")}>
        {notice}
        {children}
      </div>
    </div>
  );
  if (!foot) {
    return (
      <div className="flex min-h-0 flex-1 flex-col tall:lg:flex-row">
        {left}
        {act}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {left}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-t border-line bg-surface px-4 pt-2 pb-3 compact:gap-1 compact:p-1 short:sticky short:bottom-0 short:z-20">
        {foot.quiet?.map((key) => (
          <Button key={key.label} size="lg" disabled={key.disabled} onClick={key.onPress} className="num max-sm:flex-1">
            {key.label}
          </Button>
        ))}
        <Reason>{foot.action.waitsFor}</Reason>
        <div className="ml-auto w-[calc(var(--ticket-w)-2rem)] max-sm:w-full">
          <GreenKey action={foot.action} className="min-h-16" />
        </div>
      </div>
    </div>
  );
}

export interface ActColumnProps {
  /** What is being typed: "Bizum", "14,00 + 10,00", "24,00 €". */
  figure?: { label: string; value: string; hint?: string };
  /** The green key. Left out while something is asked: nothing stands there, so that nothing suggests an answer. */
  action?: FrameAction;
  /** White keys above it (on phones beside it), two at most: "Terminar". */
  keys?: readonly FrameKey[];
  /** What is shown, if it changes while the column stays: "pad", "result". */
  screen?: string;
  /** The number pad, a list, or an <AskPanel>. */
  children?: ReactNode;
}

/** The right column, as wide as the ticket; on phones the panel at the bottom. */
export function ActColumn({ figure, action, keys = [], screen, children }: ActColumnProps) {
  const awake = useDeaf(screen);
  return (
    <aside
      aria-label="Qué hacer"
      className="flex max-h-[calc(100dvh-10rem)] shrink-0 flex-col border-t border-line bg-surface tall:lg:max-h-none tall:lg:w-(--ticket-w) tall:lg:border-t-0 tall:lg:border-l short:sticky short:bottom-0 short:z-20 short:max-h-none"
    >
      {figure && (
        <div className="flex items-baseline justify-between gap-3 px-4 pt-3 compact:pt-2">
          <span className="text-lg font-semibold text-ink-muted">
            {figure.label}
            {figure.hint && <span className="num block text-base font-normal">{figure.hint}</span>}
          </span>
          <span className="num cartel text-4xl whitespace-nowrap compact:text-3xl">{figure.value}</span>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 empty:hidden compact:px-2 compact:py-2">{children}</div>
      {(action || keys.length > 0) && (
        <footer className={cn("flex flex-col gap-2 px-4 py-3 compact:grid compact:gap-1 compact:p-1", keys.length + (action ? 1 : 0) > 1 && "compact:grid-cols-2")}>
          <div className="empty:hidden compact:col-span-full compact:px-3">{action?.waitsFor && <Reason>{action.waitsFor}</Reason>}</div>
          {keys.map((key) => (
            <Button key={key.label} size="lg" fullWidth disabled={key.disabled} onClick={awake(key.onPress)} className="num compact:px-2">
              {key.label}
            </Button>
          ))}
          {action && <GreenKey action={action} screen={screen} />}
        </footer>
      )}
    </aside>
  );
}

export interface AmountRowProps {
  label: string;
  /** Under the label, muted. */
  hint?: string;
  /** "24,00 €", "Nada", "No lo sé"; null = nobody has said: "sin contar" or what `empty` says. Never 0 for that. */
  value: string | null;
  empty?: string;
  /** The pad types into this one. */
  active?: boolean;
  /** "Nada", "No lo sé": shown in the active row while it has no value. */
  answers?: readonly string[];
  /** Left out for a figure that is only shown. */
  onActivate?: () => void;
  onAnswer?: (answer: string) => void;
}

/** One amount of a form. The whole row chooses it; the pad on the right fills it. */
export function AmountRow({ label, hint, value, empty = "", active = false, answers = [], onActivate, onAnswer }: AmountRowProps) {
  const words = (
    <>
      <span className="min-w-0 flex-1 text-left">
        <span className="text-lg font-semibold">{label}</span>
        {hint && <span className="num block text-ink-muted">{hint}</span>}
      </span>
      {!(active && value === null && answers.length > 0) && <span className={cn("num text-lg", value === null ? "text-ink-muted" : "font-semibold")}>{value ?? empty}</span>}
    </>
  );
  const row = "flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-2";
  return (
    <div
      className={cn("flex flex-wrap items-center gap-2 bg-surface first:rounded-t-card last:rounded-b-card", active && "outline-2 -outline-offset-2 outline-ink")}
      // The phone's panel covers half the screen: the row being typed stays in sight above it.
      ref={(element) => {
        if (active) element?.scrollIntoView({ block: "nearest" });
      }}
    >
      {onActivate ? (
        <button type="button" aria-pressed={active} onClick={onActivate} className={cn(row, "select-none active:bg-canvas")}>
          {words}
        </button>
      ) : (
        <div className={row}>{words}</div>
      )}
      {active && value === null && answers.length > 0 && (
        <span className="flex gap-2 pr-2">
          {answers.map((answer) => (
            <Button key={answer} onClick={() => onAnswer?.(answer)}>
              {answer}
            </Button>
          ))}
        </span>
      )}
    </div>
  );
}

/** Rows that belong together: one white box with a line between them. */
export function RowGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      {title && <h2 className="text-base font-semibold text-ink-muted">{title}</h2>}
      <div className="divide-y divide-line rounded-card border border-line bg-surface">{children}</div>
    </section>
  );
}
