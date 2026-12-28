import { Apple } from "lucide-react";
import { cn } from "@/lib/cn";

/** The product's mark, as in the favicon (a white apple on the primary green), and its name. */
export function BrandMark({ size = "lg" }: { size?: "md" | "lg" }) {
  const large = size === "lg";
  return (
    <p className="flex items-center gap-3">
      <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-key bg-primary text-on-primary", large ? "size-14" : "size-10")}>
        <Apple className={large ? "size-9" : "size-6"} strokeWidth={2.25} />
      </span>
      <span className={cn("cartel", large ? "text-4xl" : "text-2xl")}>Huerta</span>
    </p>
  );
}
