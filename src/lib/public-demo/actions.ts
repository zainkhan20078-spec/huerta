"use server";

import { cookies } from "next/headers";
import type { ActionResult } from "../contracts";
import { VISITOR_COOKIES } from "./visitor";

/** "Empezar de nuevo" (src/components/demo/RestartDemo.tsx): the visitor's own changes are forgotten. */
export async function restartDemo(): Promise<ActionResult<null>> {
  const jar = await cookies();
  for (const name of VISITOR_COOKIES) jar.delete(name);
  return { ok: true, data: null };
}
