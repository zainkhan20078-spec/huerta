"use server";

import { z } from "zod";
import { action } from "@/lib/actions";
import { UuidSchema, type ActionResult } from "@/lib/contracts";
import { parseInput } from "@/lib/errors";
import { readRows } from "@/lib/supabase/read";
import { getServiceClient } from "@/lib/supabase/server";
import { DbId } from "@/lib/supabase/values";

const InputSchema = z.object({ booking_id: UuidSchema });
const IdsSchema = z.array(z.object({ id: DbId }));

/** Owner: how many lines of products hang on a total, asked by the till before the total is changed. */
export async function countScaleProducts(input: z.input<typeof InputSchema>): Promise<ActionResult<number>> {
  return action("admin/countScaleProducts", "owner", async () => {
    const { booking_id } = parseInput(InputSchema, input);
    const db = getServiceClient();
    const reports = readRows("scale_reports.count", IdsSchema, await db.from("scale_reports").select("id").eq("booking_id", booking_id));
    if (reports.length === 0) return 0;
    const lines = readRows("scale_report_rows.count", IdsSchema, await db.from("scale_report_rows").select("id").in("report_id", reports.map((r) => r.id)));
    return lines.length;
  });
}
