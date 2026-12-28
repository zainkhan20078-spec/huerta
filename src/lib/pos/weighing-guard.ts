/**
 * A weighed product goes on the ticket once per weighing: a double tap with the same produce
 * still on the pan would charge it twice. The till shows the ignored tap and offers to add it
 * anyway. Only weighed sales come here. The open ticket has the last word: a line that was
 * charged, emptied or removed is no second tap, whatever the pan still reads.
 */

/** Readings this close are the same weighing: two 5 g divisions of a counter scale. */
export const SAME_WEIGHING_GRAMS = 10;

export class Weighing {
  /** What was on the pan when the first product of this weighing was added. */
  private grams: number | null = null;
  private readonly products = new Set<string>();

  /** Every reading of the scale: an emptied or changed pan starts a new weighing. */
  observe(grams: number): void {
    if (this.grams !== null && (grams <= 0 || Math.abs(grams - this.grams) > SAME_WEIGHING_GRAMS)) this.reset();
  }

  /** Whether the open ticket already has this product from this weighing. */
  has(productId: string, ticket: readonly { product_id: string }[]): boolean {
    return this.products.has(productId) && ticket.some((line) => line.product_id === productId);
  }

  add(productId: string, grams: number): void {
    this.grams ??= grams;
    this.products.add(productId);
  }

  /** Its line was taken off the ticket: adding it again is meant. */
  forget(productId: string): void {
    this.products.delete(productId);
  }

  reset(): void {
    this.grams = null;
    this.products.clear();
  }
}
