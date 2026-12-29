import { assertShopAccess, requireSession } from "@/lib/auth/session";
import { tillName } from "@/lib/auth/till-name";
import { correctedTime } from "@/lib/closing/clock";
import { NewSaleSchema, RecordSaleResponseSchema } from "@/lib/contracts";
import { jsonOk, parseBody, route } from "@/lib/http";
import { callRpc } from "@/lib/supabase/rpc-errors";
import { getServiceClient } from "@/lib/supabase/server";

/**
 * POST /api/pos/sales — RecordSaleRequest -> rpc record_sale -> RecordSaleResponse
 * (200, duplicate:true on replays). The till's offline queue parks 4xx answers in
 * failedSales and retries 5xx ones (record_sale is idempotent on sale_id).
 */
export const POST = route("pos/sales", async (request) => {
  const session = await requireSession();
  const sale = await parseBody(request, NewSaleSchema, "Venta no válida");
  assertShopAccess(session, sale.shop_id);
  const db = getServiceClient();
  const result = await callRpc(
    db,
    "record_sale",
    {
      p_sale_id: sale.sale_id,
      p_shop_id: sale.shop_id,
      p_payment_method: sale.payment_method,
      // Weighed lines or units: the schema has already dropped anything else.
      p_items: sale.items,
      p_sold_at: correctedTime(sale.sold_at, sale.sent_at),
      p_device_id: await tillName(db, session, sale.device_id),
    },
    RecordSaleResponseSchema,
  );
  return jsonOk(result);
});
