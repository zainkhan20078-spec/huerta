import { diceFor } from "./product-day";

/**
 * The public demo's scale total for one evening: the day in, rows out. Invented money; nothing here has been
 * tried with a scale. For a shop that sells on its own scale the integrator writes no tickets and these rows
 * instead, the takings being what its tickets would have come to.
 *
 * For the guide: "Tienda 3 charges on its own scale. At closing somebody types the day's total from the
 * print-out, after discounts, and says whether it has been deleted on the scale. Huerta asks only when a
 * figure could be wrong or could hold another day, and each answer says what the day then comes to. Such a
 * day has money and no sales per product."
 */

export const SCALE_COLUMNS = {
  scale_bookings: "id, shop_id, day_from, day_to, has_products, answers, made_at",
  scale_reports: "booking_id, scale_no, unused, printed_total, was_reset",
} as const;

export type ScaleDayRows = Record<keyof typeof SCALE_COLUMNS, (string | number | boolean | null)[][]>;

/** An id made of its name: the same day gives the same rows. */
export function dayId(name: string): string {
  const dice = diceFor(name);
  const hex = (digits: number) => Array.from({ length: digits }, () => dice(16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
}

/** `takings` in cents; `at`: when it was typed, after the shop shut (20:50). */
export function scaleDay({ shop, day, takings, at }: { shop: number; day: string; takings: number; at: string }): ScaleDayRows {
  const id = dayId(`${day} scale ${shop}`);
  return {
    scale_bookings: [[id, shop, day, day, false, "{}", at]],
    scale_reports: [[id, 1, false, takings / 100, true]],
  };
}
