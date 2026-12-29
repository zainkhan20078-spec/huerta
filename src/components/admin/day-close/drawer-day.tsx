import type { ComponentType } from "react";
import type { ShopEvening } from "@/lib/day-close/shop-evening";

export interface DrawerDayProps {
  shopId: number;
  day: string;
  drawer: NonNullable<ShopEvening["drawer"]>;
}

/** The sum of the drawer in the shop's evening, with "Ver el mes". Empty until G fills it with its DrawerDay. */
export const drawerDay: ComponentType<DrawerDayProps> | null = null;
