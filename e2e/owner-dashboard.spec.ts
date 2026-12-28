import { RecordSaleResponseSchema } from "@/lib/contracts";
import { toCents } from "@/lib/money";
import { expect, test } from "./support/fixtures";
import { todayOnDashboard } from "./support/owner";
import { enableScaleSimulator, nextPost, openTill, ticket, weighAndTap } from "./support/till";

/** Spec §S7: the owner's "Hoy" figures per shop. */

test("a sale on the Shop 1 till shows up in the owner's figures for today", async ({ till, owner }) => {
  await owner.goto("/admin");
  const before = await todayOnDashboard(owner, "Tienda 1");

  await openTill(till);
  await enableScaleSimulator(till);
  await weighAndTap(till, "Naranja", 1000);
  const saleResponse = nextPost(till, "/api/pos/sales");
  await ticket(till).getByRole("button", { name: "Cobrar" }).click();
  const sale = RecordSaleResponseSchema.parse(await (await saleResponse).json());

  await owner.reload();
  expect(await todayOnDashboard(owner, "Tienda 1")).toEqual({
    revenueCents: before.revenueCents + toCents(sale.total_amount),
    tickets: before.tickets + 1,
  });
});
