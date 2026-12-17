import { Badge } from "@/components/ui/Badge";
import { remainingCrates } from "@/lib/admin/drafts";
import type { DraftLineDto } from "@/lib/admin/types";
import { formatInt } from "@/lib/money";
import type { Shop } from "@/lib/shops";

/** "Shop 1: n · Shop 2: n · Shop 3: n" plus the crates still on the van in the warning tone. */
export function CrateChips({ line, shops }: { line: DraftLineDto; shops: readonly Shop[] }) {
  const unassigned = remainingCrates(line);
  return (
    <ul aria-label="Reparto de cajas por tienda" className="flex flex-wrap gap-2">
      {shops.map((s) => (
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
