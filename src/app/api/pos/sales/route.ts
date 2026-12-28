import { assertShopAccess, requireSession } from "@/lib/auth/session";
import { RecordSaleRequestSchema, RecordSaleResponseSchema } from "@/lib/contracts";
import { jsonOk, parseBody, route } from "@/lib/http";
import { DEMO_TILL_DEVICE_ID } from "@/lib/public-demo/config";
import { assertDemoSale } from "@/lib/public-demo/limits";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/pos/sales — RecordSaleRequest -> rpc record_sale -> RecordSaleResponse
 * (200, duplicate:true on replays). The till's offline queue parks 4xx answers in
 * failedSales and retries 5xx ones (record_sale is idempotent on sale_id).
 */
export const POST = route("pos/sales", async (request) => {
  const session = await requireSession();
  const sale = await parseBody(request, RecordSaleRequestSchema, "Venta no válida");
  assertShopAccess(session, sale.shop_id);
  const demo = await assertDemoSale(sale.items, sale.sold_at);
  const result = await callRpc(
    getServiceClient(),
    "record_sale",
    {
      p_sale_id: sale.sale_id,
      p_shop_id: sale.shop_id,
      p_payment_method: sale.payment_method,
      p_items: sale.items.map((i) => ({ product_id: i.product_id, grams_sold: i.grams_sold, price_per_kg: i.price_per_kg })),
      p_sold_at: sale.sold_at,
      // Public demo: every visitor's till is the demo till (free text otherwise, and the
      // nightly reset refuses a database holding any other device).
      ...(demo ? { p_device_id: DEMO_TILL_DEVICE_ID } : sale.device_id ? { p_device_id: sale.device_id } : {}),
    },
    RecordSaleResponseSchema,
  );
  return jsonOk(result);
});
