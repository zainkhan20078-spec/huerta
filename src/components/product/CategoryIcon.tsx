import { Apple, Carrot, LeafyGreen, Nut, Package, type LucideIcon } from "lucide-react";
import type { CategoryBracket } from "@/lib/contracts";

export interface CategoryVisual {
  Icon: LucideIcon;
  /** Colour of the strip on top of a photo-less product tile (category tokens in globals.css). */
  strip: string;
}

/**
 * The one icon and strip colour per category, on the till and on the owner's screens.
 * A Record, so adding a category to CATEGORY_BRACKETS fails to compile until it has a visual.
 */
export const CATEGORY_VISUAL: Record<CategoryBracket, CategoryVisual> = {
  Fruta: { Icon: Apple, strip: "bg-cat-fruta" },
  Verdura: { Icon: Carrot, strip: "bg-cat-verdura" },
  Hortaliza: { Icon: LeafyGreen, strip: "bg-cat-hortaliza" },
  "Frutos Secos": { Icon: Nut, strip: "bg-cat-frutos-secos" },
  Otros: { Icon: Package, strip: "bg-cat-otros" },
};

/** Category glyph (decorative: the category name is always written next to it). */
export function CategoryIcon({ category, className }: { category: CategoryBracket; className?: string }) {
  const { Icon } = CATEGORY_VISUAL[category];
  return <Icon className={className} aria-hidden />;
}
