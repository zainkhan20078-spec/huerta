/**
 * Joins truthy class names. Tiny replacement for clsx; keeps the dependency list short.
 *
 * It does NOT resolve Tailwind conflicts: with `cn("border-line", "border-alert")` the
 * winner is whichever utility Tailwind happens to emit later in the stylesheet, not the
 * one passed last. So primitives expose variant props (Card `tone`, Modal `size`,
 * Button `variant`) instead of letting callers override their base utilities, and a
 * caller's `className` only adds layout (margin, width, grid placement, shrink).
 */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
