import { cn } from "@/lib/cn";

/**
 * A loading placeholder in the place and at the final size of what is coming (#E4E4E7), so
 * nothing moves when the data arrives. No pulse: the frame and the labels say what is loading.
 * Size it with `className` (h-*, w-*, aspect-*).
 */
export function Blank({ className }: { className?: string }) {
  // data-blank: the public demo can see that a screen is still loading (components/demo/SignInWait.tsx).
  return <span aria-hidden data-blank={process.env.PUBLIC_DEMO === "1" ? "" : undefined} className={cn("block rounded-tag bg-line", className)} />;
}
