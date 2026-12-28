"use client";

import { Search, X } from "lucide-react";
import { useRef } from "react";
import { cn } from "@/lib/cn";

/** Search of a long table: 64 px, its name inside it (and for screen readers), the magnifier first and a key to clear it. */
export function SearchField({ label, value, onValueChange, className }: { label: string; value: string; onValueChange: (value: string) => void; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className={cn(
        "flex min-h-16 items-center rounded-key border border-field bg-surface focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary",
        className,
      )}
    >
      <label className="flex min-h-15.5 min-w-0 flex-1 items-center gap-3 pl-4">
        <Search className="size-6 shrink-0 text-ink-muted" aria-hidden />
        <span className="sr-only">{label}</span>
        <input
          ref={input}
          type="search"
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          placeholder={label}
          autoComplete="off"
          enterKeyHint="search"
          className="w-full min-w-0 bg-transparent text-lg text-ink outline-none placeholder:text-ink-muted [&::-webkit-search-cancel-button]:appearance-none"
        />
      </label>
      {value !== "" && (
        <button
          type="button"
          aria-label="Borrar la búsqueda"
          onClick={() => {
            onValueChange("");
            input.current?.focus();
          }}
          className="grid size-15.5 shrink-0 place-items-center rounded-key text-ink-muted active:bg-canvas"
        >
          <X className="size-6" aria-hidden />
        </button>
      )}
    </div>
  );
}
