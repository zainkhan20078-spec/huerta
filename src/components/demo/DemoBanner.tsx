/** Height of the strip; the full-height screens (min-h-dvh, h-dvh) give it up. */
const STYLES = `:root{--demo-strip:2rem}body:has([data-demo-tag]){--demo-strip:0px}
body:has([data-demo-tag]) [data-demo-strip]{display:none}
.h-dvh{height:calc(100dvh - var(--demo-strip))}.min-h-dvh{min-height:calc(100dvh - var(--demo-strip))}`;

/**
 * Shown on every screen of the public demo, and only there (DemoShell). One quiet 32 px line:
 * amber and the slate of the price cards keep their meaning. Phones drop the second half. The
 * till shows a tag beside the shop's name instead (PosTopBar, data-demo-tag), so it loses no
 * height. Nothing in it is for tapping: "Empezar de nuevo" is on the launcher (RestartDemo).
 */
export function DemoBanner() {
  return (
    <aside
      data-demo-strip
      aria-label="Aviso de demostración"
      className="sticky top-0 z-50 flex h-8 items-center gap-2 overflow-hidden border-b border-line bg-surface px-4 text-sm whitespace-nowrap text-ink lg:px-6"
    >
      <style>{STYLES}</style>
      <p>
        <strong className="font-bold">Demo:</strong> datos inventados<span className="max-sm:hidden">, no es una tienda real</span>.
      </p>
      <p lang="en" className="text-ink-muted">
        Simulated data<span className="max-sm:hidden">, not a real shop</span>.
      </p>
    </aside>
  );
}
