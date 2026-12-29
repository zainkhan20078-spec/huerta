"use client";

import { Delete } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { PIN_KEY } from "@/components/ui/PinPad";
import { playErrorTone } from "@/lib/audio/chime";
import { cn } from "@/lib/cn";
import { padShown, press, type PadKey, type PadKind } from "@/lib/pos/pad";

export interface PadExtraKey {
  label: ReactNode;
  /** Read aloud instead of the label: "media caja". */
  spoken?: string;
  onPress: () => void;
  disabled?: boolean;
}

export interface NumberPadProps {
  /** The text as typed; padValue(value, kind) says what it comes to. */
  value: string;
  onChange: (value: string) => void;
  kind: PadKind;
  /** The most it may come to, in cents, grams, units or quarters. */
  max?: number;
  /** A key for adding up. */
  plus?: boolean;
  /** "Siguiente": to the next field, nothing else. */
  next?: () => void;
  /** Enter on a keyboard, where there is no "Siguiente": what the green key does. */
  onEnter?: () => void;
  /** In the comma's place, for units and crates. */
  corner?: PadExtraKey | "plus";
  /** Up to four keys beside the digits (parts of a crate). Not together with `plus` and `next`. */
  side?: readonly PadExtraKey[];
  /** Why a key changed nothing: show it for 3 s where the green key says why it is grey. */
  onRefused?: (reason: string) => void;
}

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
const QUARTERS = [
  ["¼", "un cuarto"],
  ["½", "medio"],
  ["¾", "tres cuartos"],
] as const;
/** What a real keyboard may send. The dot of a number block is a comma here. */
const TYPED: Readonly<Record<string, PadKey>> = { ",": ",", ".": ",", "+": "+", Backspace: "del", ...Object.fromEntries(["0", ...DIGITS].map((d) => [d, d as PadKey])) };

const WORDS = "px-2 text-xl leading-tight";
/** On phones and under 720 px (five rows, a figure and the green key do not fit), + and "Siguiente" stand in a fourth column. */
const FOURTH = "low-pad:col-span-1 low-pad:col-start-4 low-pad:h-full";
/** Literal, so that Tailwind finds them. */
const SIDE_ROWS = ["row-start-1", "row-start-2", "row-start-3", "row-start-4"] as const;

/**
 * A key acts when the finger comes down: with two thumbs overlapping, `click` loses both digits. A click that
 * no finger made (Enter on the key, a screen reader) has detail 0 and counts as well. The key does not take
 * the focus, so that Enter on a keyboard goes on to mean "Siguiente".
 */
function PadButton({ onPress, spoken, disabled, className, children }: { onPress: () => void; spoken?: string; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={spoken}
      disabled={disabled}
      onPointerDown={(event) => {
        if (event.button === 0) onPress();
      }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event: MouseEvent) => {
        if (event.detail === 0) onPress();
      }}
      className={cn(PIN_KEY, "disabled:border-line disabled:bg-line disabled:text-ink-muted disabled:shadow-none", className)}
    >
      {children}
    </button>
  );
}

/** A keystroke that belongs to somebody else: a field, a dialog over the pad, or Enter on a key that has the focus. */
function isForOthers(event: KeyboardEvent, pad: HTMLElement | null): boolean {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return true;
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest("input, textarea, select, [contenteditable]")) return true;
  if (event.key === "Enter" && target?.closest("button, a[href]")) return true;
  return [...document.querySelectorAll("dialog:modal")].some((dialog) => !dialog.contains(pad));
}

/**
 * The one number pad of the tablet: kilos, euros, units or crates, by touch or with a real keyboard, and no
 * <input>, so no keyboard of the system comes up. It draws the keys only; the figure stands where the form
 * wants it (padShown). As wide as its column; keys are 64 to 80 px high.
 */
export function NumberPad({ value, onChange, kind, max, plus, next, onEnter, corner, side, onRefused }: NumberPadProps) {
  const pad = useRef<HTMLDivElement>(null);
  // Two fingers can come down before the screen is drawn again: the second goes on from the first.
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);

  const type = (key: PadKey) => {
    const { text, refused } = press(latest.current, key, kind, max);
    if (refused !== null) {
      playErrorTone();
      onRefused?.(refused);
    }
    // Delete with nothing typed is said all the same: the form may be showing a figure of its own, from the scale.
    if (text === latest.current && !(key === "del" && text === "")) return;
    latest.current = text;
    onChange(text);
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (isForOthers(event, pad.current)) return;
    if (event.key === "Enter") {
      const go = next ?? onEnter;
      if (!go) return;
      event.preventDefault();
      if (!event.repeat) go();
      return;
    }
    const key = TYPED[event.key];
    if (key === undefined || (key === "+" && !plus && corner !== "plus")) return;
    event.preventDefault();
    // A digit held down is one digit; delete held down goes on.
    if (!event.repeat || key === "del") type(key);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // The comma is the smallest sign and the dearest to miss: it is drawn larger.
  const digit = (key: PadKey, spoken?: string) => (
    <PadButton key={key} spoken={spoken} onPress={() => type(key)} className={key === "," ? "text-readout" : "text-3xl"}>
      {key === "," ? <span className="-translate-y-2.5">,</span> : key}
    </PadButton>
  );
  const extra = ({ label, spoken, onPress, disabled }: PadExtraKey, className?: string) => (
    <PadButton spoken={spoken} disabled={disabled} onPress={onPress} className={cn(WORDS, className)}>
      {label}
    </PadButton>
  );
  const whole = kind === "units" || kind === "crates";
  const last = plus === true || next !== undefined;
  const rows = plus && next ? "low-pad:row-span-2" : "low-pad:row-span-4";

  return (
    <div
      ref={pad}
      role="group"
      aria-label="Teclado de números"
      className={cn("grid w-full gap-2", side ? "grid-cols-4" : "grid-cols-3", !side && last && "low-pad:grid-cols-[1fr_1fr_1fr_minmax(6.5rem,1fr)]")}
    >
      <span role="status" className="sr-only">
        {padShown(value)}
      </span>
      {kind === "crates" && QUARTERS.map(([key, spoken]) => digit(key, spoken))}
      {DIGITS.map((key) => digit(key))}
      {whole ? corner === "plus" ? digit("+", "más") : corner ? extra(corner) : <span /> : digit(",", "coma")}
      {digit("0")}
      <PadButton spoken="Borrar" onPress={() => type("del")}>
        <Delete className="size-8" aria-hidden />
      </PadButton>
      {side?.slice(0, 4).map((key, i) => (
        <PadButton key={i} spoken={key.spoken} disabled={key.disabled} onPress={key.onPress} className={cn(WORDS, "col-start-4", SIDE_ROWS[i])}>
          {key.label}
        </PadButton>
      ))}
      {!side && plus && (
        <PadButton spoken="más" onPress={() => type("+")} className={cn("text-3xl low-pad:row-start-1", !next && "col-span-3", FOURTH, rows)}>
          +
        </PadButton>
      )}
      {!side && next && (
        <PadButton onPress={next} className={cn("px-2 text-lg", plus ? "col-span-2 low-pad:row-start-3" : "col-span-3 low-pad:row-start-1", FOURTH, rows)}>
          Siguiente
        </PadButton>
      )}
    </div>
  );
}
