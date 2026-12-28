import { describeEntry, describeWhen, describeWho, type ShopNames } from "@/lib/features/menu";
import type { FeatureLogEntry } from "@/lib/features/server";
import { MoreRows } from "../MoreRows";

/** Rows shown before "Ver los otros N". */
const SHOWN = 10;

/** Who switched what and when, newest first. */
export function RecentChanges({
  changes,
  shopName,
  thisDevice,
  today,
}: {
  changes: readonly FeatureLogEntry[];
  shopName: ShopNames;
  thisDevice: string | null;
  today: string;
}) {
  const rows = (entries: readonly FeatureLogEntry[]) => (
    <ul className="divide-y divide-line">
      {entries.map((entry) => (
        <li key={entry.id} className="min-h-10 px-3 py-2 md:flex md:items-baseline md:justify-between md:gap-4 md:px-4">
          <p className="font-semibold">{describeEntry(entry, shopName)}</p>
          <p className="num text-sm text-ink-muted">
            {describeWho(entry, thisDevice)}, {describeWhen(entry.changed_at, today)}
          </p>
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-labelledby="recent-changes">
      <h2 id="recent-changes" className="mb-3 text-xl font-bold">
        Cambios recientes
      </h2>
      {changes.length === 0 ? (
        <p className="text-ink-muted">Todavía no se ha cambiado nada.</p>
      ) : (
        <div className="rounded-card border border-line bg-surface">
          {rows(changes.slice(0, SHOWN))}
          <MoreRows count={Math.max(0, changes.length - SHOWN)}>{rows(changes.slice(SHOWN))}</MoreRows>
        </div>
      )}
    </section>
  );
}
