import { SIGN_WORDS, type Sum, type SumTerm } from "@/lib/admin/sum";
import { cn } from "@/lib/cn";

/**
 * The day's sum on slate, the loudest thing on an owner screen and only once per view. Down the
 * page like a sum on paper; across it once the panel is wide enough for its terms, where every
 * figure of a line, the result included, stands on one baseline (a 56 px strut in each term).
 */

/** Written out whole: Tailwind only sees complete class names. Three terms fit where five do not. */
const ACROSS = {
  few: {
    panel: "@min-[44rem]/slate:px-6 @min-[44rem]/slate:pt-5 @min-[44rem]/slate:pb-5",
    line: "@min-[44rem]/slate:grid @min-[44rem]/slate:grid-cols-(--terms) @min-[44rem]/slate:gap-x-10",
    next: "@min-[44rem]/slate:mt-4 @min-[44rem]/slate:border-t @min-[44rem]/slate:border-tiza/20 @min-[44rem]/slate:pt-4",
    term: "@min-[44rem]/slate:flex-col @min-[44rem]/slate:items-stretch @min-[44rem]/slate:gap-0 @min-[44rem]/slate:p-0",
    label: "@min-[44rem]/slate:py-0",
    value: "@min-[44rem]/slate:relative @min-[44rem]/slate:h-14 @min-[44rem]/slate:text-readout",
    figure: "@min-[44rem]/slate:text-3xl @min-[44rem]/slate:leading-none @min-[54rem]/slate:text-4xl",
    fifth: "",
    sixth: "",
    sign: "@min-[44rem]/slate:-left-8 @min-[44rem]/slate:top-1.5 @min-[44rem]/slate:w-6 @min-[44rem]/slate:text-center @min-[44rem]/slate:text-2xl @min-[44rem]/slate:leading-14 @min-[44rem]/slate:font-normal",
    result: "@min-[44rem]/slate:m-0 @min-[44rem]/slate:border-0 @min-[44rem]/slate:[grid-column:-2/-1]",
    total: "@min-[44rem]/slate:text-readout",
    unit: "@min-[44rem]/slate:text-2xl @min-[44rem]/slate:leading-none",
  },
  many: {
    panel: "@min-[56rem]/slate:px-8 @min-[56rem]/slate:pt-6 @min-[56rem]/slate:pb-6.5",
    line: "@min-[56rem]/slate:grid @min-[56rem]/slate:grid-cols-(--terms) @min-[56rem]/slate:gap-x-9 @min-[68rem]/slate:gap-x-12",
    next: "@min-[56rem]/slate:mt-4.5 @min-[56rem]/slate:border-t @min-[56rem]/slate:border-tiza/20 @min-[56rem]/slate:pt-4.5",
    term: "@min-[56rem]/slate:flex-col @min-[56rem]/slate:items-stretch @min-[56rem]/slate:gap-0 @min-[56rem]/slate:p-0",
    label: "@min-[56rem]/slate:py-0",
    value: "@min-[56rem]/slate:relative @min-[56rem]/slate:h-14 @min-[56rem]/slate:text-readout",
    figure: "@min-[56rem]/slate:text-3xl @min-[56rem]/slate:leading-none @min-[68rem]/slate:text-4xl",
    /** Five terms get their full size later, more never do. */
    fifth: "@min-[56rem]/slate:text-3xl @min-[56rem]/slate:leading-none @min-[79rem]/slate:text-4xl",
    sixth: "@min-[56rem]/slate:text-2xl @min-[56rem]/slate:leading-none @min-[79rem]/slate:text-3xl",
    sign: "@min-[56rem]/slate:-left-8 @min-[56rem]/slate:top-1.5 @min-[56rem]/slate:w-6 @min-[56rem]/slate:text-center @min-[56rem]/slate:text-2xl @min-[56rem]/slate:leading-14 @min-[56rem]/slate:font-normal @min-[68rem]/slate:-left-9.25",
    result: "@min-[56rem]/slate:m-0 @min-[56rem]/slate:border-0 @min-[56rem]/slate:[grid-column:-2/-1]",
    total: "@min-[56rem]/slate:text-readout",
    unit: "@min-[56rem]/slate:text-2xl @min-[56rem]/slate:leading-none",
  },
} as const;

/** Widths of the terms by how many the longest line has; the last column is the result's. */
const TERM_COLUMNS: Record<number, string> = {
  3: "repeat(3, minmax(0, 1fr)) minmax(16rem, 1.6fr)",
  4: "minmax(0, 216fr) minmax(0, 184fr) minmax(0, 216fr) minmax(0, 150fr) minmax(16.5rem, 340fr)",
  5: "minmax(0, 1.25fr) repeat(3, minmax(0, 1fr)) minmax(0, 0.8fr) minmax(16.5rem, 1.9fr)",
  6: "minmax(0, 1.3fr) repeat(4, minmax(0, 1fr)) minmax(0, 0.9fr) minmax(16.5rem, 1.7fr)",
};

type Look = (typeof ACROSS)[keyof typeof ACROSS];

function Sign({ sign, look, result }: { sign: SumTerm["sign"]; look: Look; result?: boolean }) {
  if (sign === "") return null;
  return (
    <>
      <span aria-hidden className={cn("absolute left-0 text-xl font-semibold text-tiza", result ? "leading-10" : "leading-8", look.sign)}>
        {sign}
      </span>
      <span className="sr-only">{SIGN_WORDS[sign]}</span>
    </>
  );
}

function Line({ sum, look, figure, next, place }: { sum: Sum; look: Look; figure: string; next: boolean; place?: string }) {
  const { terms, result } = sum;
  return (
    <dl className={cn(next && "mt-5 print:mt-0", look.line, next && look.next, place)}>
      {terms.map((term) => (
        <div key={term.label} className={cn("relative flex items-baseline justify-between gap-3 pl-6", look.term)}>
          <dt className={cn("py-1 leading-6 font-semibold text-tiza", look.label)}>{term.label}</dt>
          <dd className={cn("whitespace-nowrap", look.value)}>
            <Sign sign={term.sign} look={look} />
            <span className={term.words ? "text-base font-semibold text-tiza" : cn("num cartel text-2xl", figure)}>{term.value}</span>
          </dd>
        </div>
      ))}
      <div className={cn("relative mt-1.5 flex items-baseline justify-between gap-3 border-t border-tiza pt-1.5 pl-6", look.term, look.result)}>
        <dt className={cn("py-1 leading-6 font-semibold", look.label)}>{result.label}</dt>
        <dd className={cn("whitespace-nowrap", look.value)}>
          <Sign sign="=" look={look} result />
          <span className={cn("num cartel text-4xl", look.total)}>{result.value}</span>{" "}
          <span className={cn("text-xl font-semibold text-tiza", look.unit)}>{result.unit}</span>
        </dd>
      </div>
    </dl>
  );
}

/** `label`: what the sum is, for screen readers. `lastFirstOnPhones`: down a phone the last sum comes first, so that it is in sight. */
export function SlateSum({ label, sums, lastFirstOnPhones = false }: { label: string; sums: readonly Sum[]; lastFirstOnPhones?: boolean }) {
  const turned = lastFirstOnPhones && sums.length === 2;
  const terms = Math.max(3, ...sums.map((s) => s.terms.length));
  const look = terms <= 3 ? ACROSS.few : ACROSS.many;
  const figure = terms <= 4 ? look.figure : terms === 5 ? look.fifth : look.sixth;
  const columns = TERM_COLUMNS[terms] ?? `repeat(${terms}, minmax(0, 1fr)) minmax(16.5rem, 2fr)`;
  return (
    <section aria-label={label} className="@container/slate">
      <div
        style={{ "--terms": columns } as React.CSSProperties}
        className={cn("rounded-card bg-pizarra px-4 pt-4 pb-5 text-white print:grid print:auto-cols-fr print:grid-flow-col print:gap-10 print:border print:border-ink print:bg-white print:text-ink print:**:text-ink", turned && "max-sm:flex max-sm:flex-col", look.panel)}
      >
        {sums.map((sum, i) => (
          <Line key={`${sum.result.label} ${sum.result.unit}`} sum={sum} look={look} figure={figure} next={i > 0} place={turned ? (i === 0 ? "max-sm:mt-5" : "max-sm:order-first max-sm:mt-0") : undefined} />
        ))}
      </div>
    </section>
  );
}
