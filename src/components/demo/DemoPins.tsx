/**
 * The published demo PINs, on the PIN screen of the public demo only (src/app/login/page.tsx).
 * As wide as the keypad column under it (LoginForm).
 */
export function DemoPins({ ownerPin, staffPin }: { ownerPin: string; staffPin: string }) {
  return (
    <div role="note" className="flex w-full max-w-72 flex-col gap-2 rounded-card border border-line bg-surface px-4 py-3 text-sm">
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 text-base">
        <dt>PIN de encargado</dt>
        <dd className="num font-bold">{ownerPin}</dd>
        <dt>PIN de tienda</dt>
        <dd className="num font-bold">{staffPin}</dd>
      </dl>
      <p lang="en" className="text-ink-muted">
        Demo PINs: the first opens everything, the second one till.
      </p>
    </div>
  );
}
