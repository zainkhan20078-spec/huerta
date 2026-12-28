import { Search } from "lucide-react";
import { cn } from "@/lib/cn";

/** Search of a long table: 64 px, its name inside it (and for screen readers), the magnifier first. */
export function SearchField({ label, value, onValueChange, className }: { label: string; value: string; onValueChange: (value: string) => void; className?: string }) {
  return (
    <label
      className={cn(
        "flex min-h-16 items-center gap-3 rounded-key border border-field bg-surface px-4 focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-primary",
        className,
      )}
    >
      <Search className="size-6 shrink-0 text-ink-muted" aria-hidden />
      <span className="sr-only">{label}</span>
      <input
        type="search"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        placeholder={label}
        autoComplete="off"
        enterKeyHint="search"
        className="w-full min-w-0 bg-transparent text-lg text-ink outline-none placeholder:text-ink-muted"
      />
    </label>
  );
}
