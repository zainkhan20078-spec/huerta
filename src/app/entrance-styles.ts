/**
 * The entrance (launcher and PIN) as classes, ported from the approved mock
 * (art direction, entrance/entrance.css). One left edge on both screens, so the wordmark never
 * moves between them.
 */
export const ENTRANCE_PAGE = "grid min-h-[calc(100dvh-var(--demo-strip,0px))] grid-cols-[minmax(0,1fr)] content-start px-4 pt-4 lg:px-6 lg:pt-6.5";

export const MAST = "grid gap-2.5 lg:min-h-12 lg:grid-cols-3 lg:items-start lg:gap-x-4";

/** A press shrinks a key and hides its lower edge. */
export const PRESS = "select-none transition-transform duration-75 active:scale-[0.98] active:shadow-none focus-visible:outline-offset-3";

/** A shop is a crate: the picture is the key, on its printed ground, with a 3 px lower edge. */
export const CRATE = "relative block overflow-hidden rounded-key bg-(--ground)";

/** Its lower edge: the printed ground, a third darker. */
export const CRATE_EDGE = "shadow-[0_3px_0_color-mix(in_srgb,var(--ground)_68%,#000)]";
/** The same from lg only (written out: Tailwind reads class names as they are spelt). */
export const CRATE_EDGE_LG = "lg:shadow-[0_3px_0_color-mix(in_srgb,var(--ground)_68%,#000)]";

/** The crate picture, held to the right so the fruit shows on a low phone crate. */
export const CRATE_PICTURE = "absolute inset-0 size-full object-cover object-[100%_var(--y,50%)]";

/** A real shop has the same key in white. */
export const CRATE_PLAIN = "border border-line bg-surface shadow-key";

/** The name card, where the price sits on the till. The caller places its bottom edge. */
export const CRATE_CARD =
  "absolute left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-baseline gap-x-2.5 rounded-tag bg-surface px-3 py-1.5 sm:px-4 sm:py-2 lg:left-4";

/** A real shop's key holds its name alone, across the whole key. */
export const CRATE_PLAIN_CARD = "absolute inset-0 flex flex-wrap content-center items-baseline gap-x-2.5 px-5 lg:px-6";

export const CRATE_CARD_NAME = "max-w-full truncate text-3xl";

/** A manager's key; the caller sets its height. */
export const DESK_KEY = "flex items-center gap-3 rounded-key border border-line bg-surface px-3 py-2 shadow-key";
