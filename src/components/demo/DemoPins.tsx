/** The published demo PINs, on the PIN screen of the public demo only (src/app/login/page.tsx). */
export function DemoPins({ ownerPin, staffPin }: { ownerPin: string; staffPin: string }) {
  return (
    <div role="note" className="w-full max-w-sm rounded-2xl border border-line bg-surface px-4 py-3 text-center text-sm">
      <p className="font-bold">
        PIN de encargado: <span className="num">{ownerPin}</span> · PIN de tienda: <span className="num">{staffPin}</span>
      </p>
      <p lang="en" className="text-ink-muted">
        Demo PINs: the owner PIN opens everything, the shop PIN only one till.
      </p>
    </div>
  );
}
