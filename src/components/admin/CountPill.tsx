import { Badge } from "@/components/ui/Badge";
import { formatInt } from "@/lib/money";

/** How many there are, beside a heading; nothing when there are none. */
export function CountPill({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <Badge tone="neutral" shape="pill">
      {formatInt(count)}
    </Badge>
  );
}
