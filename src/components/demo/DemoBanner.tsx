import { restartDemo } from "@/lib/public-demo/actions";

/** Height of the banner; the full-height screens (min-h-dvh, h-dvh) give it up. */
const HEIGHT = "2.25rem";

const STYLES = `.h-dvh{height:calc(100dvh - ${HEIGHT})}.min-h-dvh{min-height:calc(100dvh - ${HEIGHT})}`;

/**
 * Shown on every screen of the public demo, and only there (src/app/layout.tsx). One quiet line:
 * amber and the slate of the price cards keep their meaning. Phones have room for the first
 * half in Spanish and the button.
 */
export function DemoBanner() {
  return (
    <aside
      aria-label="Aviso de demostración"
      style={{ height: HEIGHT }}
      className="sticky top-0 z-50 flex items-center gap-x-3 overflow-hidden border-b border-line bg-surface px-4 text-sm whitespace-nowrap text-ink max-sm:px-3"
    >
      <style>{STYLES}</style>
      <p>
        <strong className="font-bold">Demo:</strong> datos inventados<span className="max-sm:hidden">, no es una tienda real</span>.
      </p>
      <p lang="en" className="text-ink-muted max-sm:hidden">
        Simulated data, not a real shop.
      </p>
      {/* Forgets this visitor's changes. */}
      <form action={restartDemo} className="ml-auto">
        <button type="submit" className="min-h-8 px-2 font-semibold underline">
          Empezar de nuevo
        </button>
      </form>
    </aside>
  );
}
