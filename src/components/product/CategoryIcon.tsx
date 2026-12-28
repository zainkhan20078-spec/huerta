import { Apple, Carrot, CupSoda, LeafyGreen, Nut, Package, type LucideIcon } from "lucide-react";
import type { CategoryBracket } from "@/lib/contracts";

/**
 * The one icon per category, on the till and on the owner's screens (a carrot for Hortaliza,
 * leaves for Verdura). Categories have no colour. A Record, so adding a category to
 * CATEGORY_BRACKETS fails to compile until it has an icon.
 */
export const CATEGORY_ICON: Record<CategoryBracket, LucideIcon> = {
  Fruta: Apple,
  Verdura: LeafyGreen,
  Hortaliza: Carrot,
  "Frutos Secos": Nut,
  Otros: Package,
  Envasados: CupSoda,
};

/** Category glyph (decorative: the category name is always written next to it). */
export function CategoryIcon({ category, className }: { category: CategoryBracket; className?: string }) {
  const Icon = CATEGORY_ICON[category];
  return <Icon className={className} aria-hidden />;
}
