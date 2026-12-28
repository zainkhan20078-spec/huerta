import { Badge } from "@/components/ui/Badge";
import { remainingCrates } from "@/lib/admin/drafts";
import type { DraftLineDto } from "@/lib/admin/types";
import { formatInt } from "@/lib/money";
import type { Shop } from "@/lib/shops";

/** Crates unloaded per shop (only shops that have some), plus those still on the van. */
export function CrateChips({ line, shops }: { line: DraftLineDto; shops: readonly Shop[] }) {
  const unassigned = remainingCrates(line);
  return (
    <ul aria-label="Reparto de cajas por tienda" className="flex flex-wrap gap-2">
      {shops
        .filter((s) => line.crates_by_shop[s.id] > 0)
        .map((s) => (
          <li key={s.id}>
            <Badge tone="neutral">
              {s.name}: {formatInt(line.crates_by_shop[s.id])}
            </Badge>
          </li>
        ))}
      {unassigned > 0 && (
        <li>
          <Badge tone="warn">{formatInt(unassigned)} sin asignar</Badge>
        </li>
      )}
    </ul>
  );
}
