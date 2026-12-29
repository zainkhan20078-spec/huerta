import { ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** Something that waits on the owner, beside the day: an icon, a title, up to three lines, and the way to it. */
export function DeskLink({ href, icon, title, lines, tone }: { href: string; icon: ReactNode; title: string; lines: readonly string[]; tone?: "warn" }) {
  return (
    <Link
      href={href}
      className="flex min-h-20 items-center gap-4 rounded-key border border-line bg-surface py-3 pr-3 pl-4 shadow-key active:scale-[0.98] active:bg-canvas active:shadow-none"
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-lg leading-6 font-semibold">{title}</span>
        {lines.map((line) => (
          <span key={line} className={cn("num block text-sm", tone === "warn" ? "text-warn-ink" : "text-ink-muted")}>
            {line}
          </span>
        ))}
      </span>
      <ChevronRight className="size-7 shrink-0 text-ink-muted" aria-hidden />
    </Link>
  );
}
