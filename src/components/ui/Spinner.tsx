import { LoaderCircle } from "lucide-react";

/** The one loading indicator for route segments: a spinning icon plus a Spanish label. */
export function Spinner({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center justify-center gap-3 text-lg font-semibold text-ink-muted">
      <LoaderCircle className="size-7 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
      {label}
    </p>
  );
}
