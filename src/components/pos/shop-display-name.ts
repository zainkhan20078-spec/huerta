import { shopLabel, shopName, type Shop } from "@/lib/shops";

/** On screen a shop without a readable name is "Tienda 2", never the spec's English "Shop 2". */
export function displayShopName(shops: readonly Shop[], id: number): string {
  const name = shopName(shops, id);
  return name === shopLabel(id) ? `Tienda ${id}` : name;
}
