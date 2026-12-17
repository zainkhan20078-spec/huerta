import { Apple, Carrot, LeafyGreen, Nut, Package, type LucideIcon } from "lucide-react";
import type { CategoryBracket } from "@/lib/contracts";

export interface CategoryVisual {
  Icon: LucideIcon;
  /** Soft background of a photo-less product tile (category tokens in globals.css). */
  tint: string;
  /** Text / glyph colour on that tint (contrast ≥ 4.5:1). */
  ink: string;
}

/**
 * The one icon and tint per category, on the till and on the owner's screens.
 * A Record, so adding a category to CATEGORY_BRACKETS fails to compile until it has a visual.
 */
export const CATEGORY_VISUAL: Record<CategoryBracket, CategoryVisual> = {
  Fruta: { Icon: Apple, tint: "bg-cat-fruta", ink: "text-cat-fruta-ink" },
  Verdura: { Icon: Carrot, tint: "bg-cat-verdura", ink: "text-cat-verdura-ink" },
  Hortaliza: { Icon: LeafyGreen, tint: "bg-cat-hortaliza", ink: "text-cat-hortaliza-ink" },
  "Frutos Secos": { Icon: Nut, tint: "bg-cat-frutos-secos", ink: "text-cat-frutos-secos-ink" },
  Otros: { Icon: Package, tint: "bg-cat-otros", ink: "text-cat-otros-ink" },
};

/** Category glyph (decorative: the category name is always written next to it). */
export function CategoryIcon({ category, className }: { category: CategoryBracket; className?: string }) {
  const { Icon } = CATEGORY_VISUAL[category];
  return <Icon className={className} aria-hidden />;
}
