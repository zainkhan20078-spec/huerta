"use client";

import { BadgePercent, LayoutGrid } from "lucide-react";
import { CategoryIcon } from "@/components/product/CategoryIcon";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useFeature } from "@/lib/features/client";
import { POS_CATEGORIES, type PosCategory } from "@/lib/pos/catalog";

// Icons only on wide screens so the five tabs fit next to the ticket at 1024 px.
const TAB_ICON_CLASS = "hidden size-5 xl:block";

function TabIcon({ tab }: { tab: PosCategory }) {
  if (tab === "Todo") return <LayoutGrid className={TAB_ICON_CLASS} aria-hidden />;
  if (tab === "Ofertas") return <BadgePercent className={TAB_ICON_CLASS} aria-hidden />;
  return <CategoryIcon category={tab} className={TAB_ICON_CLASS} />;
}

export function CategoryTabs({ value, onChange, label = "Categoría" }: { value: PosCategory; onChange: (value: PosCategory) => void; label?: string }) {
  const offers = useFeature("offers");
  return (
    <SegmentedControl
      label={label}
      value={value}
      onChange={onChange}
      fullWidth
      size="lg"
      className="overflow-x-auto"
      options={POS_CATEGORIES.filter((c) => offers || c !== "Ofertas").map((c) => ({ value: c, label: c, icon: <TabIcon tab={c} /> }))}
    />
  );
}
