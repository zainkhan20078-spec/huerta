/** Height of the banner; the full-height screens (min-h-dvh, h-dvh) give it up. */
const HEIGHT = "3.25rem";

const STYLES = `.h-dvh{height:calc(100dvh - ${HEIGHT})}.min-h-dvh{min-height:calc(100dvh - ${HEIGHT})}`;

/** Shown on every screen of the public demo, and only there (src/app/layout.tsx). */
export function DemoBanner() {
  return (
    <aside
      aria-label="Aviso de demostración"
      style={{ height: HEIGHT }}
      className="sticky top-0 z-50 flex flex-col items-center justify-center overflow-hidden border-b-2 border-warn bg-warn-soft px-3 text-center text-sm font-semibold leading-tight text-ink"
    >
      <style>{STYLES}</style>
      <p>DEMO: datos inventados, no es una tienda real.</p>
      <p lang="en">Public demo with simulated data. Not a real shop.</p>
    </aside>
  );
}
