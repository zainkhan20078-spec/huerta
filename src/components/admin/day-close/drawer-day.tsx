import type { ComponentType } from "react";
import type { ShopEvening } from "@/lib/day-close/shop-evening";
import { DrawerDay } from "../cash/DrawerDay";

export interface DrawerDayProps {
  shopId: number;
  day: string;
  drawer: NonNullable<ShopEvening["drawer"]>;
}

/** The sum of the drawer in the shop's evening, with "Ver el mes". The step around it has "Cambiar" already. */
function EveningDrawer({ shopId, day, drawer }: DrawerDayProps) {
  return <DrawerDay shopId={shopId} cash={{ ...drawer.cash, day, movements: drawer.movements, counts: drawer.counts ?? [], history: drawer.history, typed: drawer.typed }} correct={false} />;
}

export const drawerDay: ComponentType<DrawerDayProps> | null = EveningDrawer;
