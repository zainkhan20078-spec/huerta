import { cn } from "@/lib/cn";

/** One word or two beside a record: amber when somebody has to look, plain otherwise. No pill, no icon. */
export function Mark({ text, warn }: { text: string; warn: boolean }) {
  return <span className={cn("text-sm", warn ? "font-semibold text-warn-ink" : "text-ink-muted")}>{text}</span>;
}
