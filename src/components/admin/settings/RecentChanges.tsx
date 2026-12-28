import { Card } from "@/components/ui/Card";
import { describeEntry, describeWhen, describeWho, type ShopNames } from "@/lib/features/menu";
import type { FeatureLogEntry } from "@/lib/features/server";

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
  return (
    <section aria-labelledby="recent-changes" className="flex flex-col gap-3">
      <h3 id="recent-changes" className="text-xl font-bold">
        Cambios recientes
      </h3>
      {changes.length === 0 ? (
        <Card className="p-4 text-ink-muted">Todavía no se ha cambiado nada.</Card>
      ) : (
        <Card>
          <ul className="flex flex-col divide-y divide-line">
            {changes.map((entry) => (
              <li key={entry.id} className="px-4 py-3">
                <p className="font-semibold">{describeEntry(entry, shopName)}</p>
                <p className="num text-sm text-ink-muted">
                  {describeWhen(entry.changed_at, today)} · {describeWho(entry, thisDevice)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}
