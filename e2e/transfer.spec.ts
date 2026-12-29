import { TransferRequestResponseSchema } from "@/lib/contracts";
import { expect, test } from "./support/fixtures";
import { findProduct, inventory, nextPost, openTill, serverStock, TILL_SYNC_TIMEOUT } from "./support/till";

/** Spec §S6 "Pedir Traspaso": a till asks another shop for crates; the owner approves; the stock moves. */

/** A Tienda 3 stock cell the Tienda 1 till can ask from: "{crates} {kg}: pedir traspaso de {product} desde Tienda 3, que tiene {n} cajas". */
const FROM_SHOP_3 = /: pedir traspaso de (.+) desde Tienda 3, que tiene /;

test("Tienda 1 asks Tienda 3 for a crate, the owner approves it and the crate's grams move between the shops", async ({ till, owner }) => {
  await openTill(till);
  await till.getByRole("radio", { name: "Otras tiendas" }).click();

  // Whatever Tienda 3 has in stock right now: earlier runs may have emptied some products.
  const offer = till.getByRole("button", { name: FROM_SHOP_3 }).first();
  const product = FROM_SHOP_3.exec((await offer.getAttribute("aria-label")) ?? "")?.[1];
  if (product === undefined) throw new Error("Tienda 3 has nothing to transfer");
  const before = { shop1: await serverStock(till, 1, product), shop3: await serverStock(till, 3, product) };

  // The stock table is shown whole and the screen scrolls, never its own box: with a long request
  // list below it, the table's box once shrank to a 2 px strip and the cashier saw no stock.
  const table = till.getByRole("table", { name: "Stock por tienda: kilos y cajas" });
  const tableBox = await table.boundingBox();
  const tableFrame = await table.locator("..").boundingBox();
  if (tableBox === null || tableFrame === null) throw new Error("the stock table is not rendered");
  expect(tableFrame.height, "height of the stock table's box").toBeGreaterThanOrEqual(tableBox.height);

  // The cashier scrolls to the cell: it must then be on screen whole, however long the request list below is.
  await offer.scrollIntoViewIfNeeded();
  await expect(offer, `the ${product} cell of Tienda 3`).toBeInViewport({ ratio: 1 });
  await offer.click();
  const dialog = till.getByRole("dialog", { name: "Pedir traspaso" });
  const requestResponse = nextPost(till, "/api/pos/transfers");
  await dialog.getByRole("button", { name: "Pedir traspaso" }).click();
  const { transfer } = TransferRequestResponseSchema.parse(await (await requestResponse).json());
  expect(transfer).toMatchObject({ from_shop_id: 3, to_shop_id: 1, crates_requested: 1, status: "pending" });

  // The demo has no Telegram/WhatsApp bot: the request is stored and the till says to call the owner.
  await expect(dialog.getByText("Traspaso guardado, pero sin avisar")).toBeVisible();
  await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
  // Newest first, so the first row for the product is this request.
  const requestRow = till.getByRole("region", { name: "Traspasos pedidos por Tienda 1" }).getByRole("listitem").filter({ hasText: product }).first();
  await expect(requestRow).toContainText("Pendiente", { timeout: TILL_SYNC_TIMEOUT });

  await owner.goto("/admin");
  // Located by the transfer id: an older request with the same wording may still be pending.
  const card = owner.locator(`article[aria-labelledby="transfer-${transfer.id}"]`);
  await expect(card).toHaveAccessibleName(`Tienda 1 pide 1 caja de ${product} a Tienda 3`);
  const today = owner.getByRole("heading", { level: 1, name: /^Hoy, / });
  const { y: headingTop } = (await today.boundingBox())!;
  await card.getByRole("button", { name: "Aprobar" }).click();
  await expect(card).toBeHidden();
  // The answer takes the place of the keys: no figure moves and none is covered.
  await expect(owner.getByRole("region", { name: /^Traspasos/ }).getByText("Aprobado").first()).toBeVisible();
  expect((await today.boundingBox())!.y).toBe(headingTop);

  expect(await serverStock(till, 3, product)).toBe(before.shop3 - transfer.grams_amount!);
  expect(await serverStock(till, 1, product)).toBe(before.shop1 + transfer.grams_amount!);
  await expect(requestRow).toContainText("Aprobado", { timeout: TILL_SYNC_TIMEOUT });
});

test("an approval whose answer never arrives is not told as a failure, and pressing again does not move the crates twice", async ({ till, owner }) => {
  const product = "Naranja";
  const found = findProduct(await inventory(till), product);
  if (found === null) throw new Error(`${product} is not on sale`);
  // From Tienda 3, whose till is off: nothing limits what it gives.
  const asked = await till.request.post("/api/pos/transfers", { data: { from_shop_id: 3, to_shop_id: 1, product_id: found.id, crates_requested: 1 } });
  const { transfer } = TransferRequestResponseSchema.parse(await asked.json());
  const before = await serverStock(till, 1, product);

  await owner.goto("/admin");
  const card = owner.locator(`article[aria-labelledby="transfer-${transfer.id}"]`);
  // The owner's phone loses the network right after "Aprobar": the server does it, and its answer is lost.
  await owner.route(
    (url) => url.pathname === "/admin",
    async (route) => {
      await route.fetch();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await card.getByRole("button", { name: "Aprobar" }).click();
  const transfers = owner.getByRole("region", { name: /^Traspasos/ });
  await expect(transfers.getByText("No se sabe si el traspaso se ha resuelto")).toBeVisible();
  await expect(transfers.getByText("No se ha podido resolver el traspaso")).toHaveCount(0);
  expect(await serverStock(till, 1, product)).toBe(before + transfer.grams_amount!);

  await card.getByRole("button", { name: "Aprobar" }).click();
  await expect(transfers.getByText(/^Ese traspaso ya estaba aprobado/)).toBeVisible();
  await expect(card).toBeHidden();
  expect(await serverStock(till, 1, product)).toBe(before + transfer.grams_amount!);
});
